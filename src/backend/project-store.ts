import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GeneratorResult, Language, PageSettings, ProjectFile, ProjectInfo, SavedPage } from '../shared/types.js';
import { validateClassName, validateLanguage, validatePageUrl, validateSettings } from '../shared/validation.js';
import { buildFileName } from './code.js';
import { InvalidInputError } from './generator.js';
import { STATE_FOLDER } from './project.js';
import { hashOfGeneratedPart, replaceGeneratedPart } from './source-code.js';

export const CONFIG_FILE = 'page-objects.config.json';
export const LOGIN_FOLDER = '.auth';

export interface ProjectConfig {
  language?: Language;
  // Settings of all pages
  defaults: PageSettings;
  pages: PageDefinition[];
}

export interface PageDefinition {
  name: string;
  url: string;
  settings: PageSettings;
}

/** Reads the configuration that the user wrote, or undefined if there is none. */
export async function readConfig(dir: string): Promise<ProjectConfig | undefined> {
  const file = path.join(dir, CONFIG_FILE);
  if (!existsSync(file)) return undefined;
  const fail = (reason: string): never => {
    throw new InvalidInputError(`${CONFIG_FILE}: ${reason}`);
  };

  let config: Record<string, unknown>;
  try {
    config = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return fail('must contain an object');
  const { $schema: _, language, pages = [], ...defaults } = config;
  const invalid = (language === undefined ? null : validateLanguage(language)) ?? validateSettings(defaults);
  if (invalid) fail(invalid);
  if (!Array.isArray(pages)) return fail('"pages" must be a list');

  const names = new Set<string>();
  const definitions = pages.map((page, i): PageDefinition => {
    const { name, url, ...own } = Object(page);
    const where = typeof name === 'string' ? name : `page ${i + 1}`;
    // null takes back a setting that all other pages have
    const settings = Object.fromEntries(Object.entries({ ...defaults, ...own }).filter(([, value]) => value !== null));
    const reason = validateClassName(name) ?? validatePageUrl(url) ?? validateSettings(settings);
    if (reason) fail(`${where}: ${reason}`);
    if (names.has(name) || Object.hasOwn(defaults.components ?? {}, name)) fail(`the name ${name} is used twice`);
    names.add(name);
    return { name, url, settings };
  });
  return { language: language as Language | undefined, defaults, pages: definitions };
}

export async function readSavedPages(dir: string): Promise<SavedPage[]> {
  const folder = path.join(dir, STATE_FOLDER);
  if (!existsSync(folder)) return [];
  const files = (await readdir(folder)).filter((file) => file.endsWith('.json')).sort();
  return Promise.all(files.map((file) => readSavedPage(dir, file.slice(0, -5)) as Promise<SavedPage>));
}

export async function readSavedPage(dir: string, name: string): Promise<SavedPage | undefined> {
  const file = path.join(STATE_FOLDER, `${name}.json`);
  if (!existsSync(path.join(dir, file))) return undefined;
  let saved: SavedPage;
  try {
    saved = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  } catch {
    throw new InvalidInputError(`${file} cannot be read. Restore it from version control, or delete it and generate the class again.`);
  }
  if (saved?.version > 1) throw new InvalidInputError(`${file} was written by a newer version of this program. Please update it.`);
  const reason = saved?.name === name ? validateSavedPage(saved) : 'it is incomplete';
  if (reason) throw new InvalidInputError(`${file} cannot be used: ${reason}`);
  return saved;
}

/** Returns the reason why the description of a class cannot be used, or null if it is fine. */
export function validateSavedPage(saved: SavedPage): string | null {
  const isComplete = saved?.version === 1 && Array.isArray(saved.elements)
    && saved.elements.every((el) => /^[A-Za-z_]\w*$/.test(el?.name) && typeof el.locator?.value === 'string' && typeof el.locator.method === 'string');
  if (!isComplete) return 'it is incomplete';
  return validateClassName(saved.name) ?? validateLanguage(saved.language) ?? validateSettings(saved.settings);
}

/** Path of a class in the project. */
export function pageFile(name: string, language: Language): string {
  return `pages/${buildFileName(name, language)}`;
}

export async function readSource(dir: string, name: string, language: Language): Promise<string | undefined> {
  const file = path.join(dir, pageFile(name, language));
  return existsSync(file) ? readFile(file, 'utf8') : undefined;
}

/** Refuses to add a JavaScript class where Node.js cannot load it. Classes that are already there stay as they are. */
export async function checkModuleType(dir: string, name: string, language: Language): Promise<void> {
  if (language !== 'javascript' || existsSync(path.join(dir, pageFile(name, language)))) return;
  // The closest package.json counts
  const file = ['pages/package.json', 'package.json'].map((file) => path.join(dir, file)).find((file) => existsSync(file));
  let type: unknown;
  try {
    type = file && JSON.parse(await readFile(file, 'utf8'))?.type;
  } catch {
    return;
  }
  if (type === 'module') {
    throw new InvalidInputError(
      'This project uses ES modules ("type": "module" in package.json), but JavaScript classes are generated for CommonJS. Choose TypeScript: Playwright runs it in JavaScript projects as well.'
    );
  }
}

/** Returns the reason why the generated part of a class cannot be replaced, or null if nothing would get lost. */
export function findConflict(saved: SavedPage | undefined, source: string | undefined, file: string): string | null {
  if (source === undefined) return null;
  const hash = hashOfGeneratedPart(source);
  if (hash === undefined) {
    return `${file} already exists and has no generated part. Choose another name, or move the file away.`;
  }
  if (!saved) {
    return `${file} exists, but its description in ${STATE_FOLDER}/ is missing, so changes in the generated part could get lost. Restore the description from version control, or use --force on the command line.`;
  }
  return saved.hash !== hash
    ? `The generated part of ${file} was edited by hand. Move your changes below "endregion", because an update would replace them.`
    : null;
}

/** Leaves out the components that the project already has. The description of a component comes after its class. */
export function withoutExistingComponents(dir: string, files: ProjectFile[]): ProjectFile[] {
  return files.filter((file, i) => {
    const component = file.kind === 'state' ? files[i - 1] : file;
    return component.kind !== 'component' || component === files[0] || !existsSync(path.join(dir, component.path));
  });
}

/** Descriptions of the components that the project has. */
export async function readSavedComponents(dir: string, { components = {} }: PageSettings): Promise<Record<string, SavedPage | undefined>> {
  return Object.fromEntries(await Promise.all(Object.keys(components).map(async (name) => [name, await readSavedPage(dir, name)])));
}

/**
 * Writes a generated class to the project. Files of the user stay as they are: code outside of the generated part,
 * existing tests, components and configuration files. Returns the paths of the files that changed.
 */
export async function saveToProject(dir: string, result: GeneratorResult): Promise<string[]> {
  const [main] = result.files;
  const written: string[] = [];
  const isNew = !existsSync(path.join(dir, main.path));
  const { name, language }: SavedPage = JSON.parse(result.files.findLast(({ kind }) => kind === 'state')!.content);
  await checkModuleType(dir, name, language);

  for (const file of withoutExistingComponents(dir, result.files)) {
    // The user may have moved or deleted the example test since
    if (!isNew && (file.kind === 'test' || file.kind === 'config')) continue;
    const target = path.join(dir, file.path);
    const existing = existsSync(target) ? await readFile(target, 'utf8') : undefined;
    let { content } = file;
    if (file === main) {
      if (existing !== undefined) content = replaceGeneratedPart(existing, content);
    } else if (existing !== undefined && file.kind !== 'state') {
      continue;
    }
    if (content === existing) continue;
    await write(target, content);
    written.push(file.path);
  }
  return written;
}

// Replaces the file in one step, so that it is never left half written
async function write(file: string, content: string, mode?: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, content, { mode });
  await rename(temporary, file);
}

/** Saves a login for this user only and keeps it out of version control. Returns the path relative to the folder. */
export async function saveLogin(dir: string, name: string, storageState: object): Promise<string> {
  const file = path.join(LOGIN_FOLDER, `${name}.json`);
  await write(path.join(dir, LOGIN_FOLDER, '.gitignore'), '*\n');
  await write(path.join(dir, file), JSON.stringify(storageState), 0o600);
  return toPosix(file);
}

const toPosix = (file: string) => file.split(path.sep).join('/');

export async function describeProject(dir: string): Promise<ProjectInfo> {
  const [config, saved] = await Promise.all([readConfig(dir), readSavedPages(dir)]);
  const logins = existsSync(path.join(dir, LOGIN_FOLDER))
    ? (await readdir(path.join(dir, LOGIN_FOLDER))).filter((file) => file.endsWith('.json')).map((file) => `${LOGIN_FOLDER}/${file}`)
    : [];
  return {
    dir,
    pages: saved.map(({ name, language, url, component = false, elements }) => ({
      name, language, url, component,
      file: pageFile(name, language),
      locators: elements.filter(({ included }) => included).length,
    })),
    logins,
    defaults: { ...config?.defaults, language: config?.language },
  };
}

export function configTemplate(url = 'http://localhost:3000'): ProjectFile {
  const config = {
    language: 'typescript',
    allowLocal: true,
    components: { HeaderComponent: 'header' },
    pages: [
      { name: 'HomePage', url: `${url}/` },
      { name: 'LoginPage', url: `${url}/login` },
    ],
  };
  return { path: CONFIG_FILE, content: `${JSON.stringify(config, null, 2)}\n`, kind: 'config' };
}
