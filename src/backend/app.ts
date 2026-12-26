import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import type { GeneratorOptions, Language } from '../shared/types.js';
import { validateClassName, validateLanguage, validatePageUrl } from '../shared/validation.js';
import { BrowserUnavailableError, checkLocators } from './check-locators.js';
import { generatePageObject, InvalidInputError } from './generator.js';
import { loadPage } from './render-page.js';

export const app = express();
const FRONTEND_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const FRONTEND_DIR = fileURLToPath(new URL('../../dist/frontend', import.meta.url));

// Other names for this computer would let a website reach the backend through its own domain
app.use((req, res, next) => {
  if (!['localhost', '127.0.0.1'].includes(req.hostname)) {
    return res.status(403).json({ error: 'Open the app at http://localhost' });
  }
  next();
});
app.use(cors({ origin: FRONTEND_ORIGINS }));
app.use(express.json({ limit: '20mb' }));

const api = express.Router();

api.post('/fetch-url', async (req, res) => {
  try {
    const { url, allowLocal } = req.body;

    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'URL is required' });
    }

    res.json(await loadPage(url, allowLocal === true));
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(400).json({ error: errorMessage });
  }
});

api.post('/generate', (req, res) => {
  try {
    const { html, className, language = 'typescript' } = req.body;
    const invalid = validateInput(req.body);
    if (invalid) {
      return res.status(400).json({ error: invalid });
    }

    res.json(generatePageObject(html, className, language, getOptions(req.body)));
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(error instanceof InvalidInputError ? 400 : 500).json({ error: errorMessage });
  }
});

// Takes the same input as /generate and derives the locators from it again, so clients cannot send their own
api.post('/check-locators', async (req, res) => {
  try {
    const { html, className, language = 'typescript' } = req.body;
    const invalid = validateInput(req.body);
    if (invalid) {
      return res.status(400).json({ error: invalid });
    }

    const { locators } = generatePageObject(html, className, language, getOptions(req.body));
    res.json({ results: await checkLocators(html, locators) });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const status = error instanceof InvalidInputError ? 400 : error instanceof BrowserUnavailableError ? 503 : 500;
    res.status(status).json({ error: errorMessage });
  }
});

// The built frontend calls /api; the development server of the frontend removes this prefix
app.use('/api', api);
app.use(api);
app.use(express.static(path.resolve(FRONTEND_DIR)));

interface GenerateRequest extends GeneratorOptions {
  html: string;
  className: string;
  language?: Language;
}

function getOptions({ pageUrl, names, exclude }: GenerateRequest): GeneratorOptions {
  return { pageUrl: pageUrl || undefined, names, exclude };
}

function validateInput({ html, className, language = 'typescript', pageUrl, names, exclude }: Record<string, unknown>): string | null {
  if (!html || typeof html !== 'string' || !className) {
    return 'HTML and className are required';
  }
  if (names !== undefined && (typeof names !== 'object' || !names || Object.values(names).some((name) => typeof name !== 'string'))) {
    return 'names must be an object with a name for each element id';
  }
  if (exclude !== undefined && !(Array.isArray(exclude) && exclude.every((id) => Number.isInteger(id)))) {
    return 'exclude must be a list of element ids';
  }
  return validateClassName(className) ?? validateLanguage(language) ?? (pageUrl ? validatePageUrl(pageUrl) : null);
}
