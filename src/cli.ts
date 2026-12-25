import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { generatePageObject } from './backend/generator.js';
import type { Language } from './shared/types.js';
import { LANGUAGES, validateClassName, validateLanguage } from './shared/validation.js';

const USAGE = `Usage: npm run generate -- [file] --name <ClassName> [options]

Generates a Page Object class from an HTML file, or from stdin if no file (or "-") is given.

Options:
  --name <ClassName>  Name of the class, e.g. LoginPage (required)
  --lang <language>   ${LANGUAGES.join(', ')} (default: typescript)
  --out <dir>         Directory for the generated file (default: current directory)
  --force             Overwrite an existing file
  --help              Show this help`;

// npm runs scripts in the project root, but paths are relative to where the command was entered
const baseDir = process.env.INIT_CWD ?? process.cwd();

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      lang: { type: 'string', default: 'typescript' },
      out: { type: 'string', default: '.' },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  const [input = '-', ...rest] = positionals;
  if (rest.length > 0) throw new Error('Only one HTML file can be given');
  if (!values.name) throw new Error('--name is required');
  const invalid = validateClassName(values.name) ?? validateLanguage(values.lang);
  if (invalid) throw new Error(invalid);
  if (input === '-' && process.stdin.isTTY) throw new Error('Give an HTML file or pipe HTML to stdin');

  const html = input === '-' ? await text(process.stdin) : await readFile(path.resolve(baseDir, input), 'utf8');
  const result = generatePageObject(html, values.name, values.lang as Language);
  result.warnings.forEach((warning) => console.error(`Warning: ${warning}`));

  const outDir = path.resolve(baseDir, values.out);
  const outFile = path.join(outDir, result.fileName);
  await mkdir(outDir, { recursive: true });
  try {
    await writeFile(outFile, `${result.code}\n`, { flag: values.force ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`${outFile} already exists. Use --force to overwrite it.`);
    }
    throw error;
  }
  console.log(`Created ${outFile} with ${result.locatorsGenerated} locator(s)`);
}

main().catch((error) => {
  console.error(`Error: ${error instanceof Error ? error.message : error}`);
  console.error('Run "npm run generate -- --help" for usage.');
  process.exitCode = 1;
});
