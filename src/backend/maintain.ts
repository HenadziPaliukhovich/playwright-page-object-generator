import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import type {
  Changes, GeneratorResult, Language, LiveCheck, LoadedPage, PageCheck, PageSettings, SavedPage,
} from '../shared/types.js';
import { LANGUAGES } from '../shared/validation.js';
import { memberNames } from './code.js';
import { DEFAULT_TEST_ID, generatePageObject, InvalidInputError } from './generator.js';
import { parseLocators, parseUrlOf, toLocator, type ParsedLocator } from './locator-parser.js';
import { findConflict, pageFile, readConfig, readSavedPage, readSavedComponents, readSavedPages, readSource, saveToProject } from './project-store.js';
import { getAddressCheck, loadPage, withPage } from './render-page.js';
import { findGeneratedMembers, findOwnMembers, generatedPartOf, hashOfGeneratedPart, replaceGeneratedPart } from './source-code.js';

const PARALLEL_PAGES = 3;
const MIN_LOST_ELEMENTS = 3;
const MAX_LOST_METHODS = 10;

/** A class to generate, update or check, with everything needed to open its page. */
export interface Target {
  name: string;
  language: Language;
  url?: string;
  settings: PageSettings;
  saved?: SavedPage;
}

/** All classes of a project: those of the configuration file and those that were generated before. */
export async function listTargets(dir: string, names: string[] = [], overrides: PageSettings = {}): Promise<Target[]> {
  const [config, saved] = await Promise.all([readConfig(dir), readSavedPages(dir)]);
  const targets = new Map<string, Target>();
  saved.forEach((page) => {
    let { settings } = page;
    if (page.component) {
      // Components take over how the pages are opened now, for example with another login
      const current = config?.pages.find(({ url }) => url === page.url)?.settings ?? { ...settings, ...config?.defaults };
      settings = { ...current, within: settings.within, components: undefined };
    }
    targets.set(page.name, { name: page.name, language: page.language, url: page.url, settings, saved: page });
  });
  config?.pages.forEach(({ name, url, settings }) => {
    const existing = targets.get(name)?.saved;
    targets.set(name, { name, url, settings, language: existing?.language ?? config.language ?? 'typescript', saved: existing });
  });

  const unknown = names.find((name) => !targets.has(name));
  if (unknown) {
    const file = LANGUAGES.map((language) => pageFile(unknown, language)).find((file) => existsSync(path.join(dir, file)));
    if (file) {
      throw new InvalidInputError(
        `${file} was written by hand or by a version before 1.0. Check it with "check ${file}". To be able to update it, move it away, generate the class again, and copy your own methods over.`
      );
    }
    const known = [...targets.keys()].join(', ');
    throw new InvalidInputError(`There is no page object "${unknown}" in ${dir}.${known ? ` Known: ${known}` : ''}`);
  }
  return [...targets.values()]
    .filter(({ name }) => names.length === 0 || names.includes(name))
    .map((target) => ({ ...target, settings: { ...target.settings, ...overrides } }));
}

/** Opens the page of a class and generates it. The elements of an earlier version keep their names. */
export async function generateFromPage(
  dir: string, { name, language, url, settings }: Target, options: { names?: Record<number, string>; exclude?: number[] } = {}
): Promise<GeneratorResult & LoadedPage> {
  if (!url) throw new InvalidInputError(`The address of ${name} is not known. Generate it from its address first.`);
  const page = await loadPage(url, { ...settings, baseDir: dir, parts: partsOf(settings) });
  const result = await generateForProject(dir, page.html, { name, language, url, settings }, options);
  return { ...result, ...page, warnings: [...page.warnings, ...result.warnings] };
}

/** Selectors that have to be marked in the HTML for the generator. */
export function partsOf({ within, components = {} }: PageSettings): string[] {
  return [...(within ? [within] : []), ...Object.values(components)];
}

/** Generates a class from HTML, considering its earlier version and what the user added to it. */
export async function generateForProject(
  dir: string, html: string, { name, language, url, settings }: Target,
  options: { names?: Record<number, string>; exclude?: number[] } = {}
): Promise<GeneratorResult> {
  const saved = await readSavedPage(dir, name);
  const source = await readSource(dir, name, language);
  return generatePageObject(html, name, language, {
    ...options,
    pageUrl: url,
    settings,
    previous: saved,
    previousComponents: await readSavedComponents(dir, settings),
    reserved: source === undefined ? [] : findOwnMembers(source),
    component: saved?.component,
  });
}

export interface PageUpdate {
  name: string;
  file: string;
  action?: 'created' | 'updated' | 'unchanged';
  changes?: Changes;
  // Places that use elements that are gone, as "path:line"
  usages: Record<string, string[]>;
  warnings: string[];
  // Nothing was written for this page
  error?: string;
}

export interface UpdateOptions {
  dryRun?: boolean;
  // Also replace manual changes and remove most elements of a class
  force?: boolean;
}

/** Generates the classes again from their pages, and new ones for pages that have none yet. */
export async function updatePages(dir: string, targets: Target[], options: UpdateOptions = {}): Promise<PageUpdate[]> {
  // One after the other, because pages can share components
  const loaded = await inParallel(targets, async (target) => {
    try {
      return { target, result: await generateFromPage(dir, target) };
    } catch (error) {
      return { target, error: messageOf(error) };
    }
  });
  const updates: PageUpdate[] = [];
  for (const { target, result, error } of loaded) {
    const file = pageFile(target.name, target.language);
    if (!result) updates.push({ name: target.name, file, usages: {}, warnings: [], error });
    else updates.push(await applyUpdate(dir, target, result, options));
  }
  return updates;
}

async function applyUpdate(
  dir: string, { name, language, saved }: Target, result: GeneratorResult & LoadedPage, { dryRun, force }: UpdateOptions
): Promise<PageUpdate> {
  const file = pageFile(name, language);
  const source = await readSource(dir, name, language);
  const { changes, warnings } = result;
  const update: PageUpdate = { name, file, changes, warnings, usages: {} };

  const conflict = findConflict(saved, source, file);
  const isEdited = source !== undefined && hashOfGeneratedPart(source) !== undefined;
  if (conflict && !(force && isEdited)) return { ...update, error: conflict };

  const removed = changes?.removed ?? [];
  const before = saved?.elements.filter(({ included }) => included).length ?? 0;
  const isOtherPage = removed.length >= MIN_LOST_ELEMENTS || (result.isRedirected && removed.length > 0);
  if (!force && isOtherPage && removed.length > before / 2) {
    return {
      ...update,
      error: `${removed.length} of ${before} elements are gone. The page may show an error or a login instead. If the change is right, use --force.`,
    };
  }

  update.usages = await findUsages(dir, removed.map(({ name: element }) => element), language);
  if (source === undefined) {
    update.action = 'created';
  } else {
    const lost = await findLostMethods(dir, source, result.code, language, removed);
    if (lost.length > 0) update.warnings = [...warnings, `These generated members are gone: ${lost.join(', ')}`];
    update.action = replaceGeneratedPart(source, `${result.code}\n`) === source ? 'unchanged' : 'updated';
  }
  if (!dryRun) await saveToProject(dir, result);
  return update;
}

// Methods that the new version of a class does not have or calls something else, for example because of a second form
async function findLostMethods(
  dir: string, source: string, code: string, language: Language, removed: Changes['removed']
): Promise<string[]> {
  const known = new Set([...findGeneratedMembers(code), ...findOwnMembers(source), ...removed.flatMap(({ name }) => memberNames(name, language))]);
  const lost = findGeneratedMembers(source).filter((name) => !known.has(name));
  const usages = await findUsages(dir, lost, language);
  return lost.filter((name) => usages[name]).concat(lost.filter((name) => !usages[name]))
    .slice(0, MAX_LOST_METHODS)
    .map((name) => (usages[name] ? `${name} (still used in ${usages[name].slice(0, 3).join(', ')})` : name))
    .concat(lost.length > MAX_LOST_METHODS ? `${lost.length - MAX_LOST_METHODS} more` : []);
}

/** Finds the lines of the project that use elements of a class. */
export async function findUsages(dir: string, names: string[], language: Language): Promise<Record<string, string[]>> {
  const usages: Record<string, string[]> = {};
  if (names.length === 0) return usages;
  const extension = language === 'python' ? /\.py$/ : /\.[jt]sx?$/;
  const patterns = names.map((name) => {
    const members = memberNames(name, language);
    return { name, pattern: new RegExp(`\\.(?:${members.join('|')})\\b|\\b${members.at(-1)}\\b`) };
  });

  const folders = [dir];
  for (const folder of folders) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['node_modules', 'venv', 'dist', 'build', '__pycache__'].includes(entry.name)) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) folders.push(file);
      if (!entry.isFile() || !extension.test(entry.name)) continue;
      const source = await readFile(file, 'utf8');
      const isGenerated = generatedPartOf(source);
      source.split('\n').forEach((line, i) => {
        if (isGenerated(i + 1)) return;
        patterns.filter(({ pattern }) => pattern.test(line)).forEach(({ name }) => {
          (usages[name] ??= []).push(`${path.relative(dir, file).split(path.sep).join('/')}:${i + 1}`);
        });
      });
    }
  }
  return usages;
}

/** Counts the matches of every locator of the classes on their real pages. */
export async function checkPages(dir: string, targets: Target[]): Promise<PageCheck[]> {
  return inParallel(targets, async ({ name, language, url, settings }) => {
    const file = pageFile(name, language);
    const source = await readSource(dir, name, language);
    if (source === undefined) {
      return { name, file, url, warnings: [], locators: [], error: `${file} does not exist. Create it with "update ${name}".` };
    }
    return checkSource({ name, file, source, language, url, settings, dir });
  });
}

/** Checks a class that is not part of a project, for example one that was written by hand. */
export async function checkFile(file: string, url: string | undefined, settings: PageSettings, dir: string): Promise<PageCheck> {
  if (!existsSync(file)) throw new InvalidInputError(`${file} does not exist`);
  const source = await readFile(file, 'utf8');
  const language = file.endsWith('.py') ? 'python' : /\.[cm]?jsx?$/.test(file) ? 'javascript' : 'typescript';
  const name = path.parse(file).name;
  return checkSource({ name, file: path.relative(dir, file) || file, source, language, url: url ?? parseUrlOf(source), settings, dir });
}

interface Source extends Target {
  file: string;
  source: string;
  dir: string;
}

async function checkSource({ name, file, source, language, url, settings, dir }: Source): Promise<PageCheck> {
  const check: PageCheck = { name, file, url, warnings: [], locators: [] };
  if (!url) return { ...check, error: 'The address of the page is not known. Generate the class again with its address, or use --url on the command line.' };
  const locators = parseLocators(source, language);
  // A page can have all its elements in components
  if (locators.length === 0 && hashOfGeneratedPart(source) === undefined) return { ...check, error: 'No Playwright locators found in this file' };

  // Several matches are fine for handwritten locators, which are often meant for lists
  const isGenerated = generatedPartOf(source);

  try {
    return await withPage(url, getAddressCheck(settings), { ...settings, baseDir: dir }, async (page, warnings) => ({
      ...check,
      warnings,
      locators: await Promise.all(
        locators.map((locator) => checkLocator(page, locator, settings.testIdAttribute, isGenerated(locator.line)))
      ),
    }));
  } catch (error) {
    return { ...check, error: messageOf(error) };
  }
}

async function checkLocator(
  page: Page, { name, line, code, steps, isOpen, skipped }: ParsedLocator, testIdAttribute = DEFAULT_TEST_ID, isSingle: boolean
): Promise<LiveCheck> {
  const result = { name, line, code };
  if (skipped) return { ...result, status: 'skipped' };
  const countAll = async (includeHidden: boolean) => {
    const locator = toLocator(page, steps, testIdAttribute, includeHidden);
    return 'count' in locator ? locator.count() : page.locator('nothing').count();
  };
  try {
    const count = await countAll(false);
    if (count > 1 && isSingle && !isOpen) return { ...result, status: 'ambiguous', count };
    if (count > 0) return { ...result, status: 'ok', count };
    // Roles are found only while the element is displayed, which may need a click first
    const hidden = await countAll(true);
    return { ...result, status: hidden > 0 ? 'hidden' : 'missing', count: hidden };
  } catch (error) {
    const [reason] = messageOf(error).split('\n');
    // A test can register engines of its own
    if (reason.includes('Unknown engine')) return { ...result, status: 'skipped' };
    // A selector that Playwright cannot read finds nothing. Other errors, such as a crash, concern the whole page.
    if (/selector|SyntaxError/.test(reason)) return { ...result, status: 'missing', count: 0 };
    throw new Error(reason);
  }
}

/** Whether something is wrong with the locators that the class should be fixed for. */
export function isBroken({ status }: LiveCheck): boolean {
  return status === 'missing' || status === 'ambiguous';
}

async function inParallel<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL_PAGES }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await run(items[i]);
    }
  }));
  return results;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
