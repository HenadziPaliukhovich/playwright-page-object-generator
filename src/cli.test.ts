import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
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
  const env: NodeJS.ProcessEnv = { ...process.env, INIT_CWD: dir, npm_package_name: 'playwright-page-object-generator' };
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

  it('adds the class and the example test to a project and keeps its configuration', () => {
    const args = ['page.html', '--project', 'e2e', '--page-url', 'http://localhost:3000/login', '--name'];
    expect(run([...args, 'LoginPage']).status).toBe(0);
    expect(read('e2e/pages/LoginPage.ts')).toContain('http://localhost:3000/login');
    expect(read('e2e/tests/LoginPage.spec.ts')).toContain(`from '../pages/LoginPage'`);
    expect(read('e2e/package.json')).toContain('@playwright/test');

    writeFileSync(path.join(dir, 'e2e/package.json'), 'mine');
    expect(run([...args, 'HomePage', '--force']).status).toBe(0);
    expect(read('e2e/pages/HomePage.ts')).toContain('class HomePage');
    expect(read('e2e/package.json')).toBe('mine');

    const refused = run([...args, 'LoginPage']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('already exists. Use --force');
  });

  it('does not add a JavaScript class where it cannot be loaded', () => {
    writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }');
    const args = ['page.html', '--project', '.', '--name', 'LoginPage'];

    const refused = run([...args, '--lang', 'javascript']);
    expect(refused).toMatchObject({ status: 1, stderr: expect.stringContaining('Choose TypeScript') });
    expect(existsSync(path.join(dir, 'pages'))).toBe(false);
    expect(run(args).status).toBe(0);
  });

  it('says that an address needs http or https', () => {
    expect(run(['example.com/login', '--name', 'LoginPage']).stderr).toContain('start it with http:// or https://');
  });

  it('does not forget a class that was generated in another language', () => {
    const args = ['page.html', '--project', '.', '--name', 'LoginPage'];
    run(args);
    const before = read('.page-objects/LoginPage.json');

    const { status, stderr } = run([...args, '--lang', 'python']);
    expect(status).toBe(1);
    expect(stderr).toContain('LoginPage already exists in pages/LoginPage.ts');
    expect(read('.page-objects/LoginPage.json')).toBe(before);
    expect(existsSync(path.join(dir, 'pages/login_page.py'))).toBe(false);
  });

  it.each([
    [['page.html'], '--name is required'],
    [['http://127.0.0.1:1/', '--name', 'LoginPage'], 'not allowed'],
    [['page.html', '--name', 'LoginPage', '--page-url', 'localhost'], 'must start with http'],
    [['page.html', '--name', 'LoginPage', '--out', 'a', '--project', 'b'], 'either --out or --project'],
    [['page.html', '--name', '../Evil'], 'must start with a capital letter'],
    [['page.html', '--name', 'Page'], 'reserved keyword'],
    [['page.html', '--name', 'LoginPage', '--lang', 'ruby'], 'not supported'],
    [['page.html', 'b.html', '--name', 'LoginPage'], 'Only one HTML file'],
    [['missing.html', '--name', 'LoginPage'], 'There is no file missing.html'],
    [['--name', 'LoginPage'], 'HTML must be a non-empty string'],
    [['page.html', '--name', 'LoginPage', '--unknown'], '--unknown'],
  ])('fails for %j', (args, message) => {
    const { status, stderr } = run(args);

    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(existsSync(path.join(dir, 'LoginPage.ts'))).toBe(false);
  });

  it('shows the usage', () => {
    expect(run(['--help']).stdout).toContain('Usage: playwright-page-object-generator [command]');
    expect(run(['generate', '--help']).stdout).toContain('--name <ClassName>');
  });
});

describe('commands for projects', () => {
  let server: Server;
  let html: string;
  let url: string;

  beforeEach(async () => {
    html = '<form><label>Email <input id="email"></label><button>Go</button></form><a href="/help">Help</a>';
    server = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html)).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}/`;
  });

  afterEach(() => {
    server.close();
  });

  // The server is in this process, so it must not be blocked
  const start = (...args: string[]) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const env = { ...process.env, INIT_CWD: dir, npm_package_name: 'playwright-page-object-generator' };
      const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { env });
      const output = { stdout: '', stderr: '' };
      child.stdout.on('data', (data) => (output.stdout += data));
      child.stderr.on('data', (data) => (output.stderr += data));
      child.on('close', (status) => resolve({ status, ...output }));
    });

  it('create, check and update a class', async () => {
    expect((await start('generate', url, '--allow-local', '--name', 'LoginPage', '--project', '.', '--names', 'typed')).status).toBe(0);
    expect(read('pages/LoginPage.ts')).toContain('emailInputLocator');
    expect(await start('check')).toMatchObject({ status: 0, stdout: expect.stringContaining('LoginPage: 3 work') });

    html = html.replace('Email', 'E-mail');
    const check = await start('check', 'pages/LoginPage.ts');
    expect(check.status).toBe(1);
    expect(check.stdout).toMatch(/NOT FOUND: emailInputLocator pages\/LoginPage.ts:\d+ getByLabel\('Email'\)/);
    expect(JSON.parse((await start('check', '--json')).stdout)).toMatchObject({ broken: 1, pages: [{ name: 'LoginPage' }] });

    const before = read('pages/LoginPage.ts');
    expect((await start('update', '--dry-run')).stdout).toContain(`~ emailInput: getByLabel('Email') → getByLabel('E-mail')`);
    expect(read('pages/LoginPage.ts')).toBe(before);
    expect((await start('update')).status).toBe(0);
    expect((await start('check')).status).toBe(0);
  });

  it('tell a page that cannot be checked from a broken locator', async () => {
    expect(await start('check')).toMatchObject({ status: 2, stderr: expect.stringContaining('no page objects') });
    expect(await start('update')).toMatchObject({ status: 1, stderr: expect.stringContaining('no page objects') });
    await start('generate', url, '--allow-local', '--name', 'LoginPage', '--project', '.');
    server.close();
    server.closeAllConnections();
    expect(await start('check')).toMatchObject({ status: 2, stdout: expect.stringContaining('could not be checked') });
    expect((await start('update')).status).toBe(1);
  });

  it('create a configuration file once', async () => {
    expect((await start('init')).status).toBe(0);
    expect(JSON.parse(read('page-objects.config.json')).pages).toHaveLength(2);
    const { stderr } = await start('init');
    expect(stderr).toContain('already exists');
    expect(stderr).not.toContain('--force');
    expect((await start('tidy')).stderr).toContain('Unknown command "tidy"');
  });
});
