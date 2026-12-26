import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { generatePageObject } from './backend/generator.js';
import type { Language, LoadedPage } from './shared/types.js';
import { LANGUAGES, validateClassName, validateLanguage, validatePageUrl } from './shared/validation.js';

const USAGE = `Usage: npm run generate -- [url or file] --name <ClassName> [options]

Generates a Page Object class from a web page, an HTML file, or from stdin if neither (or "-") is given.

Options:
  --name <ClassName>  Name of the class, e.g. LoginPage (required)
  --lang <language>   ${LANGUAGES.join(', ')} (default: typescript)
  --out <dir>         Directory for the generated class (default: current directory)
  --project <dir>     Instead of --out: directory of a Playwright project. Adds the class to pages/ and an
                      example test to tests/, and creates the configuration files if they are missing
  --page-url <url>    Address of the page for the example test, if the HTML comes from a file or stdin
  --allow-local       Allow loading pages from this computer (localhost)
  --force             Overwrite an existing class and example test
  --help              Show this help`;

// npm runs scripts in the project root, but paths are relative to where the command was entered
const baseDir = process.env.INIT_CWD ?? process.cwd();

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      lang: { type: 'string', default: 'typescript' },
      out: { type: 'string' },
      project: { type: 'string' },
      'page-url': { type: 'string' },
      'allow-local': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  const [input = '-', ...rest] = positionals;
  if (rest.length > 0) throw new Error('Only one HTML file or URL can be given');
  if (!values.name) throw new Error('--name is required');
  const invalid = validateClassName(values.name) ?? validateLanguage(values.lang);
  if (invalid) throw new Error(invalid);
  if (values.out !== undefined && values.project !== undefined) throw new Error('Use either --out or --project');
  if (input === '-' && process.stdin.isTTY) throw new Error('Give an HTML file or pipe HTML to stdin');

  const isUrl = /^https?:\/\//i.test(input);
  const pageUrl = values['page-url'] ?? (isUrl ? input : undefined);
  const invalidUrl = pageUrl === undefined ? null : validatePageUrl(pageUrl);
  if (invalidUrl) throw new Error(invalidUrl);

  const page = isUrl ? await openPage(input, values['allow-local']) : await readPage(input);
  const result = generatePageObject(page.html, values.name, values.lang as Language, { pageUrl });
  [...page.warnings, ...result.warnings].forEach((warning) => console.error(`Warning: ${warning}`));

  if (values.project !== undefined) {
    const [pageFile, testFile, ...configFiles] = result.files;
    const dir = path.resolve(baseDir, values.project);
    if (!values.force) checkMissing([pageFile, testFile].map((file) => path.join(dir, file.path)));
    for (const file of [pageFile, testFile]) await write(path.join(dir, file.path), file.content, true);
    for (const file of configFiles) {
      // The configuration belongs to the user once it exists
      const target = path.join(dir, file.path);
      if (!existsSync(target)) await write(target, file.content, false);
    }
    console.log(`Created ${path.join(dir, pageFile.path)} with ${result.locatorsGenerated} locator(s)`);
    console.log(`Created ${path.join(dir, testFile.path)}`);
    return;
  }

  const outFile = path.join(path.resolve(baseDir, values.out ?? '.'), result.fileName);
  if (!values.force) checkMissing([outFile]);
  await write(outFile, `${result.code}\n`, values.force);
  console.log(`Created ${outFile} with ${result.locatorsGenerated} locator(s)`);
}

async function openPage(url: string, allowLocal: boolean): Promise<LoadedPage> {
  // Playwright takes a moment to load and is not needed for files
  const { loadPage } = await import('./backend/render-page.js');
  return loadPage(url, allowLocal);
}

async function readPage(input: string): Promise<LoadedPage> {
  const html = input === '-' ? await text(process.stdin) : await readFile(path.resolve(baseDir, input), 'utf8');
  return { html, warnings: [] };
}

function checkMissing(files: string[]) {
  const existing = files.find((file) => existsSync(file));
  if (existing) throw new Error(`${existing} already exists. Use --force to overwrite it.`);
}

async function write(file: string, content: string, overwrite: boolean) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, { flag: overwrite ? 'w' : 'wx' });
}

main().catch((error) => {
  console.error(`Error: ${error instanceof Error ? error.message : error}`);
  console.error('Run "npm run generate -- --help" for usage.');
  process.exitCode = 1;
});
