import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { GeneratorResult, Language, PageSettings, SavedPage } from '../shared/types.js';
import { validateClassName, validateLanguage, validatePageUrl, validateSettings } from '../shared/validation.js';
import { BrowserUnavailableError } from './browser.js';
import { checkLocators } from './check-locators.js';
import { generatePageObject, InvalidInputError } from './generator.js';
import { loginName, startLogin, type Login } from './login.js';
import { checkPages, generateForProject, generateFromPage, listTargets, partsOf } from './maintain.js';
import { describeProject, findConflict, pageFile, readSavedPage, readSource, saveLogin, saveToProject, validateSavedPage } from './project-store.js';
import { loadPage, markPartsInHtml } from './render-page.js';

// The same place relative to the sources and to the compiled files
const FRONTEND_DIR = fileURLToPath(new URL('../../dist/frontend', import.meta.url));

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'none'",
  "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

interface GenerateRequest {
  html: string;
  className: string;
  language: Language;
  pageUrl?: string;
  names?: Record<number, string>;
  exclude?: number[];
  settings: PageSettings;
  // Continue from the version of the class that is in the project
  fromProject?: boolean;
  // Or from a version that the user has not saved yet
  previous?: SavedPage;
}

/** The web app and its API. With a folder, it also saves, checks and updates the page objects there. */
export function createApp(projectDir?: string) {
  const app = express();
  const loginDir = projectDir ?? process.cwd();
  let login: (Login & { name: string }) | undefined;

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    // Other names for this computer would let a website reach the backend through its own domain
    if (!['localhost', '127.0.0.1'].includes(req.hostname)) {
      return res.status(403).json({ error: 'Open the app at http://localhost' });
    }
    res.set({ 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use(express.json({ limit: '20mb' }));

  const api = express.Router();
  // Runs the handler and answers with its result
  const post = (route: string, handler: (body: Record<string, unknown>) => Promise<unknown>) => {
    api.post(route, async (req, res, next) => {
      try {
        // Browsers let other websites send only different types without asking
        if (!req.is('json')) return void res.status(415).json({ error: 'The request must contain JSON' });
        res.json(await handler(req.body ?? {}));
      } catch (error) {
        next(error);
      }
    });
  };
  const getProject = () => {
    if (!projectDir) throw new InvalidInputError('The app was started without a project');
    return projectDir;
  };

  post('/fetch-url', async ({ url, ...settings }) => {
    if (!url || typeof url !== 'string') throw new InvalidInputError('URL is required');
    const checked = checkSettings(settings);
    return asInputError(loadPage(url, { ...checked, baseDir: loginDir, parts: partsOf(checked) }));
  });

  post('/generate', async (body) => (await generate(body)).result);

  // Takes the same input as /generate and derives the locators from it again, so clients cannot send their own
  post('/check-locators', async (body) => {
    const { request, html, result } = await generate(body);
    return { results: await checkLocators(html, result.locators, request.settings.testIdAttribute) };
  });

  async function generate(body: Record<string, unknown>) {
    const request = readGenerateRequest(body);
    const { className, language, pageUrl, names, exclude, settings, previous } = request;
    const html = await markPartsInHtml(request.html, partsOf(settings));
    const result = request.fromProject
      ? await generateForProject(getProject(), html, { name: className, language, url: pageUrl, settings }, { names, exclude })
      : generatePageObject(html, className, language, { pageUrl, names, exclude, settings, previous });
    return { request, html, result };
  }

  api.get('/project', async (_, res, next) => {
    try {
      res.json(projectDir ? await describeProject(projectDir) : null);
    } catch (error) {
      next(error);
    }
  });

  post('/project/save', async (body) => {
    const dir = getProject();
    const { request, result } = await generate({ ...body, fromProject: true });
    const { className, language } = request;
    const saved = await readSavedPage(dir, className);
    const source = await readSource(dir, className, language);
    if (saved && saved.language !== language) {
      throw new InvalidInputError(`${className} already exists in ${pageFile(className, saved.language)}. Choose another name.`);
    }
    const conflict = findConflict(saved, source, pageFile(className, language));
    if (conflict) throw new InvalidInputError(conflict);
    return { files: await saveToProject(dir, result) };
  });

  // Loads the page of a class again and shows what would change, without writing anything
  post('/project/preview', async ({ name }) => {
    const dir = getProject();
    const [target] = await listTargets(dir, [String(name)]);
    const { html, ...result }: GeneratorResult & { html: string } = await asInputError(generateFromPage(dir, target));
    const { language, url, settings } = target;
    return { result, request: { html, className: target.name, language, pageUrl: url, settings, fromProject: true } };
  });

  post('/project/check', async ({ names }) => {
    const dir = getProject();
    const list = Array.isArray(names) ? names.map(String) : [];
    return { results: await checkPages(dir, await listTargets(dir, list)) };
  });

  post('/login/start', async ({ url, ...settings }) => {
    const invalid = validatePageUrl(url);
    if (invalid) throw new InvalidInputError(invalid);
    await login?.close();
    login = undefined;
    const opened = { ...(await asInputError(startLogin(String(url), checkSettings(settings)))), name: loginName(String(url)) };
    login = opened;
    opened.closed.then(() => {
      if (login === opened) login = undefined;
    });
    return {};
  });

  post('/login/save', async () => {
    if (!login) throw new InvalidInputError('The browser window was closed before the login was saved. Please log in again.');
    const { name, read, close } = login;
    const storageState = await saveLogin(loginDir, name, await read());
    login = undefined;
    await close();
    return { storageState };
  });

  post('/login/cancel', async () => {
    await login?.close();
    login = undefined;
    return {};
  });

  // The built frontend calls /api; the development server of the frontend removes this prefix
  app.use('/api', api);
  app.use(api);
  app.use(express.static(path.resolve(FRONTEND_DIR)));

  app.use((error: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    const status = error instanceof InvalidInputError ? 400 : error instanceof BrowserUnavailableError ? 503 : error.status ?? 500;
    const message = status === 413 ? 'The HTML is too large (limit: 20 MB)' : error.message || 'Unknown error';
    if (status >= 500) console.error(message);
    res.status(status).json({ error: message });
  });

  return app;
}

export const app = createApp();

// Problems with the page that the user can solve are not failures of the program
async function asInputError<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof BrowserUnavailableError) throw error;
    throw new InvalidInputError(error instanceof Error ? error.message : String(error));
  }
}

function checkSettings(settings: unknown): PageSettings {
  const invalid = validateSettings(settings);
  if (invalid) throw new InvalidInputError(invalid);
  const checked = settings as PageSettings;
  const { storageState } = checked;
  if (storageState && (path.isAbsolute(storageState) || storageState.split(/[\\/]/).includes('..'))) {
    throw new InvalidInputError('The file with the saved login must be in the folder of the project');
  }
  return checked;
}

function readGenerateRequest(
  { html, className, language = 'typescript', pageUrl, names, exclude, settings = {}, fromProject, previous }: Record<string, unknown>
): GenerateRequest {
  const fail = (reason: string): never => {
    throw new InvalidInputError(reason);
  };
  if (!html || typeof html !== 'string' || !className) fail('HTML and className are required');
  if (names !== undefined && (typeof names !== 'object' || !names || Object.values(names).some((name) => typeof name !== 'string'))) {
    fail('names must be an object with a name for each element id');
  }
  if (exclude !== undefined && !(Array.isArray(exclude) && exclude.every((id) => Number.isInteger(id)))) {
    fail('exclude must be a list of element ids');
  }
  const invalid = validateClassName(className) ?? validateLanguage(language) ?? (pageUrl ? validatePageUrl(pageUrl) : null);
  if (invalid) fail(invalid);
  if (previous !== undefined && validateSavedPage(previous as SavedPage)) fail('previous must describe an earlier version');
  return {
    html, className, language, names, exclude, previous,
    pageUrl: pageUrl || undefined,
    settings: checkSettings(settings),
    fromProject: fromProject === true,
  } as GenerateRequest;
}
