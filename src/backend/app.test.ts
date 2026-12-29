import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, createApp } from './app.js';

let server: Server;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
});

afterAll(() => {
  server.close();
});

async function post(path: string, body: object, to = server) {
  const response = await fetch(`http://127.0.0.1:${(to.address() as AddressInfo).port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

describe.each(['/generate', '/check-locators'])('%s', (path) => {
  it.each([
    [{ className: 'LoginPage' }, 'HTML and className are required'],
    [{ html: ['<p>'], className: 'LoginPage' }, 'HTML and className are required'],
    [{ html: '<p>', className: 'loginPage' }, 'must start with a capital letter'],
    [{ html: '<p>', className: 'Page' }, 'reserved keyword'],
    [{ html: '<p>', className: 'LoginPage', language: 'ruby' }, 'not supported'],
    [{ html: '<p>', className: 'LoginPage', pageUrl: 'file:///etc/hosts' }, 'must start with http'],
    [{ html: '<p>', className: 'LoginPage', names: { 0: 1 } }, 'names must be'],
    [{ html: '<p>', className: 'LoginPage', exclude: '1' }, 'exclude must be'],
    [{ html: '<p>', className: 'LoginPage', settings: { viewport: 1 } }, '"viewport" must be'],
    [{ html: '<p>', className: 'LoginPage', settings: { storageState: '../key.json' } }, 'must be in the folder of the project'],
    [{ html: '<p>', className: 'LoginPage', settings: { within: '#missing' } }, 'matches nothing'],
    [{ html: '<p>', className: 'LoginPage', fromProject: true }, 'started without a project'],
    [{ html: '<button>Go</button>', className: 'LoginPage', names: { 0: 'a b' } }, 'cannot be used as a name'],
  ])('rejects %j', async (body, error) => {
    const response = await post(path, body);

    expect(response.status).toBe(400);
    expect(response.body.error).toContain(error);
  });
});

describe('requests', () => {
  it('are also accepted with the prefix that the built frontend uses', async () => {
    expect((await post('/api/generate', { html: '<p>', className: 'LoginPage' })).status).toBe(200);
  });

  it('are refused for other host names', async () => {
    const { port } = server.address() as AddressInfo;
    const status = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, headers: { host: 'attacker.example' } }, (response) => resolve(response.statusCode));
    });

    expect(status).toBe(403);
  });

  it('load local pages only if the user allows it', async () => {
    const url = `http://localhost:${(server.address() as AddressInfo).port}/missing`;

    expect((await post('/fetch-url', { url })).body.error).toContain('not allowed');
    expect((await post('/fetch-url', { url, allowLocal: true })).body.error).toContain('HTTP 404');
  });
});

describe('/check-locators', () => {
  it('counts the matches of the generated locators and ignores locators from the client', async () => {
    const response = await post('/check-locators', {
      html: '<button>Go</button><button aria-hidden="true">Skip</button>',
      className: 'LoginPage',
      locators: [{ name: 'evil', code: 'process.exit()', locator: { method: 'locator', value: '*' } }],
    });

    expect(response).toEqual({
      status: 200,
      body: {
        results: [
          { name: 'goLocator', code: `getByRole('button', { name: 'Go' })`, count: 1 },
          // Elements with aria-hidden have no role
          { name: 'skipLocator', code: `getByText('Skip')`, count: 1 },
        ],
      },
    });
  });
});

describe('project', () => {
  let dir: string;
  let withProject: Server;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'app-'));
    withProject = createApp(dir).listen(0, '127.0.0.1');
    await new Promise((resolve) => withProject.once('listening', resolve));
  });

  afterAll(() => {
    withProject.close();
    rmSync(dir, { recursive: true });
  });

  const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
  const request = { html: '<form><input id="email"><button>Go</button></form>', className: 'LoginPage' };

  it('saves a class, keeps names and choices in the next version, and lists it', async () => {
    const saved = await post('/project/save', { ...request, names: { 0: 'login' }, exclude: [1] }, withProject);
    expect(saved).toMatchObject({ status: 200, body: { files: expect.arrayContaining(['pages/LoginPage.ts', 'tests/LoginPage.spec.ts']) } });

    const html = '<form><input id="phone"><input id="email" title="x"><button>Go</button></form>';
    const next = await post('/generate', { ...request, html, fromProject: true }, withProject);
    expect(next.body.elements.map((el: { name: string; included: boolean }) => [el.name, el.included])).toEqual([
      ['phone', true], ['login', true], ['go', false],
    ]);
    expect(next.body.changes).toMatchObject({ unchanged: 1, added: [{ name: 'phone' }], removed: [] });
    expect(read('pages/LoginPage.ts')).not.toContain('phone');
    expect((await post('/project/save', { ...request, html }, withProject)).body.files).toEqual(['pages/LoginPage.ts', '.page-objects/LoginPage.json']);
    expect(read('pages/LoginPage.ts')).toContain('phoneLocator');

    const { port } = withProject.address() as AddressInfo;
    expect(await (await fetch(`http://127.0.0.1:${port}/api/project`)).json()).toMatchObject({
      dir, logins: [], pages: [{ name: 'LoginPage', file: 'pages/LoginPage.ts', locators: 2, component: false }],
    });
  });

  it('does not add a JavaScript class to a project with ES modules', async () => {
    writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }');
    const body = { html: '<button>Go</button>', className: 'ModulePage' };

    expect(await post('/project/save', { ...body, language: 'javascript' }, withProject)).toMatchObject({ status: 400, body: { error: expect.stringContaining('ES modules') } });
    expect((await post('/project/save', body, withProject)).status).toBe(200);
  });

  it('does not overwrite files of the user', async () => {
    writeFileSync(path.join(dir, 'pages/OwnPage.ts'), 'mine');
    expect((await post('/project/save', { ...request, className: 'OwnPage' }, withProject)).body.error).toContain('no generated part');
    expect((await post('/project/save', { ...request, language: 'python' }, withProject)).body.error).toContain('already exists in pages/LoginPage.ts');
    expect(read('pages/OwnPage.ts')).toBe('mine');
    expect(existsSync(path.join(dir, 'pages/login_page.py'))).toBe(false);
  });

  it('needs a folder', async () => {
    expect((await post('/project/save', request)).body.error).toContain('started without a project');
    expect((await post('/project/check', {})).status).toBe(400);
  });

  it('cannot be changed by other websites', async () => {
    const { port } = withProject.address() as AddressInfo;
    // A website can send this kind of request without permission, but not JSON
    const response = await fetch(`http://127.0.0.1:${port}/api/project/save`, {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ ...request, className: 'EvilPage' }),
    });

    expect(response.status).toBe(415);
    expect(existsSync(path.join(dir, 'pages/EvilPage.ts'))).toBe(false);
  });
});
