#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { generatePageObject } from './backend/generator.js';
import type { Language, LoadedPage, PageCheck, PageSettings, Strategy } from './shared/types.js';
import { LANGUAGES, STRATEGIES, validateClassName, validateLanguage, validatePageUrl, validateSettings } from './shared/validation.js';

const PROGRAM = 'playwright-page-object-generator';

const PAGE_OPTIONS = `How to open the page:
  --allow-local            Allow pages from this computer (localhost)
  --allow-internal         Allow pages from the internal network as well
  --ignore-https-errors    Accept certificates that the browser does not trust, e.g. self-signed ones
  --storage-state <file>   Start with a login that was saved with "login"
  --device <name>          Open the page as on a device, e.g. "iPhone 15"
  --viewport <size>        Size of the window, e.g. 1280x720
  --wait-for <selector>    Wait until this element appears
  --click <selector>       Click on this element before the page is read, e.g. to open a dialog (can be repeated)

What the class looks like:
  --test-id <attribute>    Attribute with the test ids (default: data-testid)
  --prefer <list>          Preferred locators, separated by commas: ${STRATEGIES.join(', ')}
  --names <style>          typed: add the kind of element to the names, e.g. signInButton (default: plain)
  --within <selector>      Only elements in this part of the page, e.g. a dialog`;

const HELP: Record<string, string> = {
  main: `Usage: ${PROGRAM} [command]

Creates Playwright page objects from web pages and keeps them up to date.

Commands:
  ui          Open the web app (default)
  init        Create a configuration file for several pages
  login       Log in to a site in a browser window and save the login for the other commands
  generate    Generate one page object from an address or an HTML file
  update      Generate the page objects of a project again, without touching your own code
  check       Check on the real pages that the locators of a project still work

Run "${PROGRAM} <command> --help" for the options of a command.`,

  ui: `Usage: ${PROGRAM} ui [options]

Starts the web app on this computer.

Options:
  --project <dir>  Playwright project to save to and to maintain (default: the current directory if it is one)
  --port <number>  Port (default: 3001)`,

  init: `Usage: ${PROGRAM} init [--project <dir>]

Creates page-objects.config.json with two sample pages. Edit it and run "update" to generate the classes.`,

  login: `Usage: ${PROGRAM} login <url> [options]

Opens a browser window. Log in there, then press Enter in the terminal. The cookies and the storage of the browser are
saved in .auth/, readable only by you and ignored by Git. Your password is not saved.

Options:
  --name <name>            Name of the login (default: the host of the address)
  --project <dir>          Folder of the project (default: current directory)
  --ignore-https-errors    Accept certificates that the browser does not trust
  --device <name>          Open the page as on a device`,

  generate: `Usage: ${PROGRAM} generate [url or file] --name <ClassName> [options]

Generates a Page Object class from a web page, an HTML file, or from stdin if neither (or "-") is given.

Options:
  --name <ClassName>  Name of the class, e.g. LoginPage (required)
  --lang <language>   ${LANGUAGES.join(', ')} (default: typescript)
  --out <dir>         Directory for the generated class (default: current directory)
  --project <dir>     Instead of --out: directory of a Playwright project. Adds the class to pages/ and an
                      example test to tests/, and creates the configuration files if they are missing
  --page-url <url>    Address of the page for the example test, if the HTML comes from a file or stdin
  --force             Overwrite an existing class and example test, including your changes
  --help              Show this help

${PAGE_OPTIONS}`,

  update: `Usage: ${PROGRAM} update [ClassName...] [options]

Opens the pages again and replaces the generated part of their classes. Your own code, your tests, and the names and
elements that you chose stay. Pages of page-objects.config.json without a class get one.

Options:
  --project <dir>  Folder of the project (default: current directory)
  --dry-run        Show what would change, without writing anything
  --force          Also replace changes that you made in the generated part, and remove most elements of a class

${PAGE_OPTIONS}`,

  check: `Usage: ${PROGRAM} check [ClassName or file...] [options]

Opens the pages and counts the elements that each locator matches. Also checks classes that were written by hand.
Add the comment "page-objects-ignore" to a locator that should not be checked.

Exit code: 0 all locators work, 1 some are broken, 2 a page could not be checked

Options:
  --project <dir>  Folder of the project (default: current directory)
  --url <url>      Address of the page for a file that does not contain it
  --all            Also list the locators that work
  --json           Write the result as JSON

${PAGE_OPTIONS}`,
};

const SETTING_OPTIONS = {
  'allow-local': { type: 'boolean' },
  'allow-internal': { type: 'boolean' },
  'ignore-https-errors': { type: 'boolean' },
  'storage-state': { type: 'string' },
  device: { type: 'string' },
  viewport: { type: 'string' },
  'wait-for': { type: 'string' },
  click: { type: 'string', multiple: true },
  'test-id': { type: 'string' },
  prefer: { type: 'string' },
  names: { type: 'string' },
  within: { type: 'string' },
} satisfies ParseArgsOptionsConfig;

// npm runs the scripts of this repository in its root, but paths are relative to where the command was entered
const baseDir = (process.env.npm_package_name === PROGRAM && process.env.INIT_CWD) || process.cwd();
const resolveDir = (dir?: string) => path.resolve(baseDir, dir ?? '.');

const COMMANDS: Record<string, (args: string[]) => Promise<void>> = {
  ui: runUi,
  init: runInit,
  login: runLogin,
  generate: runGenerate,
  update: runUpdate,
  check: runCheck,
};

async function main() {
  const [first, ...rest] = process.argv.slice(2);
  if (first === 'help' || first === '--help' || first === '-h') return console.log(HELP[rest[0]] ?? HELP.main);
  if (first === '--version' || first === '-v') return console.log(readVersion());
  const command = first === undefined ? 'ui' : Object.hasOwn(COMMANDS, first) ? first : undefined;
  if (command && rest.includes('--help')) return console.log(HELP[command]);
  // Version 0.1 had only one command, without a name
  if (!command && !process.argv.includes('--name') && !/[./]/.test(first)) {
    throw new Error(`Unknown command "${first}". Commands: ${Object.keys(COMMANDS).join(', ')}`);
  }
  await (command ? COMMANDS[command](rest) : runGenerate(process.argv.slice(2)));
}

function readVersion(): string {
  // One folder up from src/ as well as from dist/
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

type SettingValues = Partial<Record<keyof typeof SETTING_OPTIONS, string | boolean | string[]>>;

/** Settings given on the command line. Paths become relative to the folder of the project. */
function readSettings(values: SettingValues, dir: string): PageSettings {
  const storageState = values['storage-state'] as string | undefined;
  const all = {
    allowLocal: values['allow-local'],
    allowInternal: values['allow-internal'],
    ignoreHTTPSErrors: values['ignore-https-errors'],
    storageState: storageState && path.relative(dir, resolveDir(storageState)).split(path.sep).join('/'),
    device: values.device,
    viewport: values.viewport,
    waitFor: values['wait-for'],
    click: values.click,
    testIdAttribute: values['test-id'],
    prefer: (values.prefer as string | undefined)?.split(',').map((item) => item.trim() as Strategy),
    naming: values.names,
    within: values.within,
  };
  const settings = Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
  const invalid = validateSettings(settings);
  if (invalid) throw new Error(invalid);
  return settings;
}

async function runUi(args: string[]) {
  const { values } = parseArgs({ args, options: { project: { type: 'string' }, port: { type: 'string' } } });
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('--port must be a number');
  const { isProject, startServer } = await import('./backend/server.js');
  const dir = resolveDir(values.project);
  if (values.project !== undefined && !existsSync(dir)) await mkdir(dir, { recursive: true });
  const projectDir = values.project !== undefined || isProject(dir) ? dir : undefined;
  const server = await startServer(projectDir, port);
  const address = server.address();
  console.log(`Open http://localhost:${typeof address === 'object' ? address?.port : port} in your browser. Press Ctrl+C to stop.`);
  console.log(projectDir
    ? `Project: ${projectDir}`
    : 'No Playwright project in this folder, so page objects can only be downloaded. Use --project <dir> to save them.');
}

async function runInit(args: string[]) {
  const { values } = parseArgs({ args, options: { project: { type: 'string' } } });
  const { configTemplate } = await import('./backend/project-store.js');
  const { path: name, content } = configTemplate();
  const file = path.join(resolveDir(values.project), name);
  if (existsSync(file)) throw new Error(`${file} already exists`);
  await write(file, content, false);
  console.log(`Created ${file}\nChange the pages in it, then run "${PROGRAM} update".`);
}

async function runLogin(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      project: { type: 'string' },
      'ignore-https-errors': SETTING_OPTIONS['ignore-https-errors'],
      device: SETTING_OPTIONS.device,
    },
  });
  const [url] = positionals;
  if (positionals.length !== 1) throw new Error('Give the address of the page with the login');
  const invalid = validatePageUrl(url);
  if (invalid) throw new Error(invalid);
  const { loginName, startLogin } = await import('./backend/login.js');
  const { saveLogin } = await import('./backend/project-store.js');
  const name = values.name ?? loginName(url);
  if (!/^[\w.-]+$/.test(name)) throw new Error('--name must contain only letters, numbers, dots and dashes');

  const dir = resolveDir(values.project);
  const login = await startLogin(url, readSettings(values, dir));
  console.log('Log in in the browser window. When you see the page that you need, press Enter here.');
  const input = createInterface({ input: process.stdin });
  const isSaved = await Promise.race([
    new Promise<boolean>((resolve) => input.once('line', () => resolve(true))),
    login.closed.then(() => false),
  ]);
  input.close();
  if (!isSaved) throw new Error('The browser window was closed before the login was saved');
  const file = await saveLogin(dir, name, await login.read());
  await login.close();
  console.log(`Saved the login to ${path.join(dir, file)}. Whoever has this file is logged in as you.`);
  console.log(`Use it with --storage-state ${file}, or with "storageState": "${file}" in page-objects.config.json.`);
}

async function runGenerate(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      lang: { type: 'string' },
      out: { type: 'string' },
      project: { type: 'string' },
      'page-url': { type: 'string' },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
      ...SETTING_OPTIONS,
    },
  });
  if (values.help) return console.log(HELP.generate);

  const [input = '-', ...rest] = positionals;
  if (rest.length > 0) throw new Error('Only one HTML file or URL can be given');
  if (!values.name) throw new Error('--name is required');
  const invalid = validateClassName(values.name) ?? validateLanguage(values.lang ?? 'typescript');
  if (invalid) throw new Error(invalid);
  if (values.out !== undefined && values.project !== undefined) throw new Error('Use either --out or --project');
  if (input === '-' && process.stdin.isTTY) throw new Error('Give an HTML file or pipe HTML to stdin');

  const isUrl = /^https?:\/\//i.test(input);
  const pageUrl = values['page-url'] ?? (isUrl ? input : undefined);
  const invalidUrl = pageUrl === undefined ? null : validatePageUrl(pageUrl);
  if (invalidUrl) throw new Error(invalidUrl);

  const dir = resolveDir(values.project);
  const { checkModuleType, pageFile, readConfig, readSavedComponents, readSavedPage, withoutExistingComponents } = await import('./backend/project-store.js');
  const config = values.project === undefined ? undefined : await readConfig(dir);
  const settings = { ...config?.defaults, ...readSettings(values, dir) };
  const language = (values.lang ?? config?.language ?? 'typescript') as Language;

  if (values.project !== undefined && !values.force) {
    const saved = await readSavedPage(dir, values.name);
    if (saved && saved.language !== language) {
      throw new Error(`${values.name} already exists in ${pageFile(values.name, saved.language)}. Choose another name, or use --force.`);
    }
  }

  if (values.project !== undefined) await checkModuleType(dir, values.name, language);
  const page = await openPage(input, isUrl, settings, dir);
  const previousComponents = values.project === undefined ? undefined : await readSavedComponents(dir, settings);
  const result = generatePageObject(page.html, values.name, language, { pageUrl, settings, previousComponents });
  [...page.warnings, ...result.warnings].forEach((warning) => console.error(`Warning: ${warning}`));

  if (values.project !== undefined) {
    const [classFile, testFile, ...otherFiles] = withoutExistingComponents(dir, result.files);
    if (!values.force) {
      checkMissing([classFile, testFile].map((file) => path.join(dir, file.path)), ` To keep your changes, use "update ${values.name}" instead.`);
    }
    for (const file of [classFile, testFile]) await write(path.join(dir, file.path), file.content, true);
    for (const file of otherFiles) {
      // The configuration belongs to the user once it exists
      const target = path.join(dir, file.path);
      if (file.kind === 'state') await write(target, file.content, true);
      else if (!existsSync(target)) await write(target, file.content, false);
    }
    console.log(`Created ${path.join(dir, classFile.path)} with ${result.locatorsGenerated} locator(s)`);
    console.log(`Created ${path.join(dir, testFile.path)}`);
    return;
  }

  const outFile = path.join(resolveDir(values.out), result.fileName);
  if (!values.force) checkMissing([outFile]);
  await write(outFile, `${result.code}\n`, values.force);
  console.log(`Created ${outFile} with ${result.locatorsGenerated} locator(s)`);
}

async function openPage(input: string, isUrl: boolean, settings: PageSettings, dir: string): Promise<LoadedPage> {
  const parts = [...(settings.within ? [settings.within] : []), ...Object.values(settings.components ?? {})];
  if (isUrl) {
    // Playwright takes a moment to load and is not needed for files
    const { loadPage } = await import('./backend/render-page.js');
    return loadPage(input, { ...settings, baseDir: dir, parts });
  }
  if (input !== '-' && !existsSync(resolveDir(input))) {
    throw new Error(`There is no file ${input}. If it is an address, start it with http:// or https://`);
  }
  const html = input === '-' ? await text(process.stdin) : await readFile(resolveDir(input), 'utf8');
  if (parts.length === 0) return { html, warnings: [] };
  const { markPartsInHtml } = await import('./backend/render-page.js');
  return { html: await markPartsInHtml(html, parts), warnings: [] };
}

async function runUpdate(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { project: { type: 'string' }, 'dry-run': { type: 'boolean' }, force: { type: 'boolean' }, ...SETTING_OPTIONS },
  });
  const dir = resolveDir(values.project);
  const { listTargets, updatePages } = await import('./backend/maintain.js');
  const targets = await listTargets(dir, positionals, readSettings(values, dir));
  if (targets.length === 0) throw new Error(`There are no page objects in ${dir} yet. Use "generate --project" or "init" first.`);

  const dryRun = values['dry-run'];
  const updates = await updatePages(dir, targets, { dryRun, force: values.force });
  for (const { name, file, action, changes, usages, warnings, error } of updates) {
    if (error) {
      console.error(`${name}: failed\n  ${error}`);
      process.exitCode = 1;
      continue;
    }
    console.log(`${name}: ${action}${dryRun && action !== 'unchanged' ? ' (dry run, nothing was written)' : ''} ${file}`);
    warnings.forEach((warning) => console.log(`  Warning: ${warning}`));
    changes?.changed.forEach((change) => console.log(`  ~ ${change.name}: ${change.from} → ${change.to}`));
    changes?.added.forEach((change) => console.log(`  + ${change.name}: ${change.code}`));
    changes?.removed.forEach((change) => {
      console.log(`  - ${change.name}: ${change.code}`);
      const places = usages[change.name] ?? [];
      if (places.length > 0) console.log(`    still used in ${places.slice(0, 5).join(', ')}${places.length > 5 ? ` and ${places.length - 5} more` : ''}`);
    });
  }
}

async function runCheck(args: string[]) {
  // A page that cannot be checked is something else than a broken locator
  process.exitCode = 2;
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      project: { type: 'string' }, url: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' }, ...SETTING_OPTIONS,
    },
  });
  const dir = resolveDir(values.project);
  const settings = readSettings(values, dir);
  const invalid = values.url === undefined ? null : validatePageUrl(values.url);
  if (invalid) throw new Error(invalid);
  const { checkFile, checkPages, isBroken, listTargets } = await import('./backend/maintain.js');
  const { pageFile } = await import('./backend/project-store.js');

  const known = await listTargets(dir, [], settings);
  const targets = known.filter(({ name, language }) =>
    positionals.length === 0
    || positionals.some((arg) => arg === name || resolveDir(arg) === path.join(dir, pageFile(name, language)))
  );
  const files = positionals.filter((arg) =>
    !targets.some(({ name, language }) => arg === name || resolveDir(arg) === path.join(dir, pageFile(name, language)))
  );
  const unknown = files.find((file) => !/\.\w+$/.test(file));
  if (unknown) await listTargets(dir, [unknown]);
  if (targets.length + files.length === 0) throw new Error(`There are no page objects in ${dir} yet`);
  if (values.url && targets.length + files.length > 1) throw new Error('--url can be used for one file only');

  const checks = await checkPages(dir, targets.map((target) => ({ ...target, url: values.url ?? target.url })));
  for (const file of files) checks.push(await checkFile(resolveDir(file), values.url, settings, dir));

  const broken = checks.flatMap(({ locators }) => locators).filter(isBroken).length;
  if (values.json) console.log(JSON.stringify({ broken, pages: checks }, null, 2));
  else checks.forEach((check) => printCheck(check, values.all ?? false));
  process.exitCode = checks.some(({ error }) => error) ? 2 : broken > 0 ? 1 : 0;
}

function printCheck({ name, file, url, error, warnings, locators }: PageCheck, showAll: boolean) {
  if (error) {
    console.log(`${name}: could not be checked\n  ${error}`);
    return;
  }
  const count = (status: string) => locators.filter((locator) => locator.status === status).length;
  const parts = [
    `${count('ok')} work`,
    ...(count('hidden') ? [`${count('hidden')} hidden at first`] : []),
    ...(count('missing') ? [`${count('missing')} missing`] : []),
    ...(count('ambiguous') ? [`${count('ambiguous')} ambiguous`] : []),
    ...(count('skipped') ? [`${count('skipped')} not checked`] : []),
  ];
  console.log(`${name}: ${parts.join(', ')} (${url})`);
  warnings.forEach((warning) => console.log(`  Warning: ${warning}`));
  const texts = { ok: 'ok', hidden: 'hidden at first', missing: 'NOT FOUND', ambiguous: 'AMBIGUOUS', skipped: 'not checked' };
  locators.filter(({ status }) => showAll || status === 'missing' || status === 'ambiguous').forEach((locator) => {
    const matches = locator.status === 'ambiguous' ? `, matches ${locator.count} elements` : '';
    console.log(`  ${texts[locator.status]}${matches}: ${locator.name} ${file}:${locator.line} ${locator.code}`);
  });
}

function checkMissing(files: string[], hint = '') {
  const existing = files.find((file) => existsSync(file));
  if (existing) throw new Error(`${existing} already exists. Use --force to overwrite it.${hint}`);
}

async function write(file: string, content: string, overwrite: boolean) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, { flag: overwrite ? 'w' : 'wx' });
}

main().catch((error) => {
  console.error(`Error: ${error instanceof Error ? error.message : error}`);
  console.error(`Run "${PROGRAM} --help" for usage.`);
  process.exitCode ||= 1;
});
