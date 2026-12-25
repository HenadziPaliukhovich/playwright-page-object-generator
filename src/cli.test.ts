import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generatePageObject } from './backend/generator.js';

const HTML = '<button>Sign In</button>';
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'generate-'));
  writeFileSync(path.join(dir, 'page.html'), HTML);
});

afterEach(() => {
  rmSync(dir, { recursive: true });
});

function run(args: string[], input = '') {
  const env = { ...process.env, INIT_CWD: dir };
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { input, env, encoding: 'utf8' });
}

const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');

describe('generate command', () => {
  it('writes the class from a file to a new directory', () => {
    const { status, stdout } = run(['page.html', '--name', 'LoginPage', '--lang', 'python', '--out', 'a/b']);

    expect(status).toBe(0);
    expect(stdout).toContain(path.join(dir, 'a/b/login_page.py'));
    expect(read('a/b/login_page.py')).toBe(`${generatePageObject(HTML, 'LoginPage', 'python').code}\n`);
  });

  it.each([[[]], [['-']]])('reads stdin with arguments %j and prints warnings', (args) => {
    const { status, stderr } = run([...args, '--name', 'LoginPage'], '<p>Nothing</p>');

    expect(status).toBe(0);
    expect(stderr).toContain('Warning: No interactive elements');
    expect(read('LoginPage.ts')).toContain('export class LoginPage');
  });

  it('overwrites a file only with --force', () => {
    writeFileSync(path.join(dir, 'LoginPage.ts'), 'mine');

    const refused = run(['page.html', '--name', 'LoginPage']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('already exists. Use --force');
    expect(read('LoginPage.ts')).toBe('mine');

    expect(run(['page.html', '--name', 'LoginPage', '--force']).status).toBe(0);
    expect(read('LoginPage.ts')).toContain('signInLocator');
  });

  it.each([
    [['page.html'], '--name is required'],
    [['page.html', '--name', '../Evil'], 'must start with a capital letter'],
    [['page.html', '--name', 'Page'], 'reserved keyword'],
    [['page.html', '--name', 'LoginPage', '--lang', 'ruby'], 'not supported'],
    [['page.html', 'b.html', '--name', 'LoginPage'], 'Only one HTML file'],
    [['missing.html', '--name', 'LoginPage'], 'ENOENT'],
    [['--name', 'LoginPage'], 'HTML must be a non-empty string'],
    [['page.html', '--name', 'LoginPage', '--unknown'], '--unknown'],
  ])('fails for %j', (args, message) => {
    const { status, stderr } = run(args);

    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(existsSync(path.join(dir, 'LoginPage.ts'))).toBe(false);
  });

  it('shows the usage', () => {
    expect(run(['--help']).stdout).toContain('Usage: npm run generate');
  });
});
