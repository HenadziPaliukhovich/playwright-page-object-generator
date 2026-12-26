import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PageCheck } from '../shared/types.js';
import { checkFile, checkPages, isBroken, listTargets, updatePages, type UpdateOptions } from './maintain.js';
import { saveLogin } from './project-store.js';
import { loadPage } from './render-page.js';

// Pages of the site under test, which change while the tests run
let pages: Record<string, string>;
let server: http.Server;
let secure: https.Server;
let base: string;
let dir: string;

const LOGIN = '<form><label>Email <input id="email"></label><input id="code" placeholder="Code"><button>Sign in</button></form><a href="/help">Help</a>';

const handler: http.RequestListener = (req, res) => {
  const { pathname } = new URL(req.url!, 'http://localhost');
  if (pathname === '/private' && req.headers.cookie !== 'session=secret') {
    res.writeHead(302, { location: '/login' }).end();
    return;
  }
  const html = pages[pathname];
  res.writeHead(html === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
};

beforeAll(async () => {
  server = http.createServer(handler).listen(0, '127.0.0.1');
  const certificates = mkdtempSync(path.join(tmpdir(), 'cert-'));
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
    '-keyout', path.join(certificates, 'key.pem'), '-out', path.join(certificates, 'cert.pem'),
  ], { stdio: 'ignore' });
  const read = (name: string) => readFileSync(path.join(certificates, name));
  secure = https.createServer({ key: read('key.pem'), cert: read('cert.pem') }, handler).listen(0, '127.0.0.1');
  await Promise.all([server, secure].map((item) => new Promise((resolve) => item.once('listening', resolve))));
  rmSync(certificates, { recursive: true });
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  secure.close();
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'project-'));
  pages = { '/login': LOGIN, '/private': '<button>Secret</button>' };
});

afterEach(() => {
  rmSync(dir, { recursive: true });
});

const file = (name: string) => path.join(dir, name);
const read = (name: string) => readFileSync(file(name), 'utf8');

function configure(config: object) {
  writeFileSync(file('page-objects.config.json'), JSON.stringify({ allowLocal: true, ...config }));
}

const configureLogin = (language = 'typescript') => configure({ language, pages: [{ name: 'LoginPage', url: `${base}/login` }] });
const update = async (options?: UpdateOptions, ...names: string[]) => updatePages(dir, await listTargets(dir, names), options);
const check = async (...names: string[]) => checkPages(dir, await listTargets(dir, names));
const brokenOf = ({ locators }: PageCheck) => locators.filter(isBroken).map(({ name, status }) => [name, status]);

describe('updatePages', () => {
  it.each([
    ['typescript', 'pages/LoginPage.ts', 'tests/LoginPage.spec.ts', '  // #endregion', '\n  mine() {}'],
    ['python', 'pages/login_page.py', 'tests/test_login_page.py', '    # endregion', '\n    def mine(self):\n        pass'],
  ])('keeps the names and the code of the user in %s when the page changes', async (language, classFile, testFile, end, own) => {
    configureLogin(language);
    expect(await update()).toMatchObject([{ name: 'LoginPage', action: 'created', changes: undefined }]);
    expect(await update()).toMatchObject([{ action: 'unchanged' }]);

    writeFileSync(file(classFile), read(classFile).replace(end, `${end}\n${own}`));
    writeFileSync(file(testFile), language === 'python' ? 'page_obj.code\n' : 'page.codeLocator();\n');
    pages['/login'] = '<form><label>E-mail address <input id="email"></label><button>Log in</button></form><a href="/help">Get help</a><button type="button">Mine</button>';

    const [preview] = await update({ dryRun: true });
    expect(read(classFile)).not.toContain('E-mail');
    const [result] = await update();
    expect(preview).toEqual(result);
    expect(result).toMatchObject({ action: 'updated', usages: { code: [`${testFile}:1`] } });
    expect(result.changes!.changed.map(({ name }) => name)).toEqual(['email', 'signIn', 'help']);
    expect(result.changes!.removed.map(({ name }) => name)).toEqual(['code']);
    // The user has a member with the first choice for this name
    expect(result.changes!.added.map(({ name }) => name)).toEqual(['mine1']);
    expect(read(classFile)).toContain(own);
    expect(read(classFile)).toContain('E-mail address');
    expect(read(testFile)).toContain('code');
    expect(await update()).toMatchObject([{ action: 'unchanged' }]);
    expect(brokenOf((await check())[0])).toEqual([]);
  });

  it('does not replace changes in the generated part unless it is forced to', async () => {
    configureLogin();
    await update();
    const edited = read('pages/LoginPage.ts').replace(`getByPlaceholder('Code')`, `getByTestId('code')`);
    writeFileSync(file('pages/LoginPage.ts'), edited);

    expect((await update())[0].error).toContain('was edited by hand');
    expect(read('pages/LoginPage.ts')).toBe(edited);
    expect((await update({ force: true }))[0].action).toBe('updated');
    expect(read('pages/LoginPage.ts')).toContain(`getByPlaceholder('Code')`);
  });

  it('refuses to overwrite a class of the user', async () => {
    configureLogin();
    mkdirSync(file('pages'));
    writeFileSync(file('pages/LoginPage.ts'), 'export class LoginPage {}');

    expect((await update({ force: true }))[0].error).toContain('no generated part');
    expect(read('pages/LoginPage.ts')).toBe('export class LoginPage {}');
  });

  it('refuses to remove most elements, for example when the page shows an error', async () => {
    configureLogin();
    await update();
    pages['/login'] = '<button>Try again</button>';

    expect((await update())[0].error).toContain('4 of 4 elements are gone');
    expect(read('pages/LoginPage.ts')).toContain('emailLocator');
    expect((await update({ force: true }))[0].changes!.removed).toHaveLength(4);
  });

  it('does not replace a small class with the page that it was redirected to', async () => {
    const storageState = await saveLogin(dir, 'site', {
      cookies: [{ name: 'session', value: 'secret', domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [],
    });
    configure({ storageState, pages: [{ name: 'PrivatePage', url: `${base}/private` }] });
    await update();
    const before = read('pages/PrivatePage.ts');
    await saveLogin(dir, 'site', { cookies: [], origins: [] });

    expect((await update())[0].error).toContain('1 of 1 elements are gone');
    expect(read('pages/PrivatePage.ts')).toBe(before);
  });

  it('says which generated methods are gone', async () => {
    const html = LOGIN.replace('<form>', '<form id="login">');
    pages['/login'] = html;
    configureLogin();
    await update();
    writeFileSync(file('tests/LoginPage.spec.ts'), 'await page.fillForm({ email: "a" });\n');
    pages['/login'] = html + '<form id="news"><input id="news-email" placeholder="News"><button>Subscribe</button></form>';

    const [{ warnings, action }] = await update();
    expect(action).toBe('updated');
    expect(warnings.join()).toContain('fillForm (still used in tests/LoginPage.spec.ts:1), submitForm');
    expect((await update())[0].warnings.join()).not.toContain('fillForm');
  });

  it('leaves a component of the user alone and restores a deleted one completely', async () => {
    pages['/a'] = '<header><a href="/">Home</a><button>Search</button></header><main><button>Pay</button></main>';
    configure({ components: { HeaderComponent: 'header' }, pages: [{ name: 'FirstPage', url: `${base}/a` }] });
    mkdirSync(file('pages'));
    writeFileSync(file('pages/HeaderComponent.ts'), 'export class HeaderComponent {}');
    await update();
    expect(read('pages/HeaderComponent.ts')).toBe('export class HeaderComponent {}');
    expect(existsSync(file('.page-objects/HeaderComponent.json'))).toBe(false);
    expect(await update()).toMatchObject([{ name: 'FirstPage', action: 'unchanged' }]);

    rmSync(file('pages/HeaderComponent.ts'));
    await update();
    pages['/a'] = pages['/a'].replace('Home', 'Start');
    rmSync(file('pages/HeaderComponent.ts'));
    await update(undefined, 'FirstPage');
    expect(await update()).toMatchObject([{ action: 'unchanged' }, { name: 'HeaderComponent', action: 'unchanged' }]);
  });

  it('keeps a locator with the row as a parameter when only one row is left', async () => {
    const table = (...names: string[]) => `<table>${names.map((name) => `<tr><td>${name}</td><td><button>Edit</button></td></tr>`).join('')}</table>`;
    pages['/login'] = table('Ann', 'Bob');
    configureLogin();
    await update();
    pages['/login'] = table('Cid');

    expect(await update()).toMatchObject([{ action: 'unchanged' }]);
    expect(read('pages/LoginPage.ts')).toContain('editInRowLocator');
  });

  it('continues with the other pages if one fails, and does not restore a deleted test', async () => {
    configure({ pages: [{ name: 'MissingPage', url: `${base}/missing` }, { name: 'LoginPage', url: `${base}/login` }] });

    expect(await update()).toMatchObject([{ name: 'MissingPage', error: 'HTTP 404: Not Found' }, { action: 'created' }]);
    expect(existsSync(file('pages/MissingPage.ts'))).toBe(false);
    rmSync(file('tests/LoginPage.spec.ts'));
    await update();
    expect(existsSync(file('tests/LoginPage.spec.ts'))).toBe(false);
  });

  it('creates one class for a part that several pages share', async () => {
    const header = '<header><a href="/">Home</a><button>Search</button></header>';
    pages['/a'] = `${header}<main><button>Search</button></main>`;
    pages['/b'] = `${header}<main><button>Pay</button></main>`;
    configure({
      components: { HeaderComponent: 'header' },
      // The component is opened like its page, without the login of the project
      storageState: '.auth/missing.json',
      pages: [{ name: 'FirstPage', url: `${base}/a`, storageState: null }, { name: 'SecondPage', url: `${base}/b`, storageState: null }],
    });
    await update();

    expect(read('pages/HeaderComponent.ts')).toContain(`searchLocator = () => this.page.locator('header').getByRole('button', { name: 'Search' })`);
    for (const name of ['FirstPage', 'SecondPage']) {
      expect(read(`pages/${name}.ts`)).toContain('return new HeaderComponent(this.page);');
      expect(read(`pages/${name}.ts`)).not.toContain('homeLocator');
    }
    // The button in the header has the same name
    expect(read('pages/FirstPage.ts')).toContain(`locator('main').getByRole('button', { name: 'Search' })`);

    pages['/a'] = pages['/a'].replace('Home', 'Start');
    expect((await update()).map(({ name, action }) => [name, action])).toEqual([
      ['FirstPage', 'unchanged'], ['HeaderComponent', 'updated'], ['SecondPage', 'unchanged'],
    ]);
    const checks = await check();
    expect(checks.map(brokenOf)).toEqual([[], [], []]);
    expect(checks.map(({ error }) => error)).toEqual([undefined, undefined, undefined]);
  });

  it.each([
    ['{', 'page-objects.config.json:'],
    [{ pages: [{ name: 'login', url: 'http://localhost' }] }, 'login: Class name must start'],
    [{ pages: [{ name: 'LoginPage', url: 'localhost' }] }, 'LoginPage: The page address must start'],
    [{ pages: [{ name: 'A', url: 'http://a' }, { name: 'A', url: 'http://b' }] }, 'used twice'],
    [{ waitfor: 'x' }, 'Unknown setting "waitfor"'],
    [{ viewport: 'big' }, '"viewport" must be a size'],
    [{ language: 'ruby' }, 'not supported'],
  ])('explains what is wrong with the configuration %j', async (config, message) => {
    writeFileSync(file('page-objects.config.json'), typeof config === 'string' ? config : JSON.stringify(config));

    await expect(listTargets(dir)).rejects.toThrow(message);
  });
});

describe('the description of a class', () => {
  it('has to exist before the generated part is replaced', async () => {
    configureLogin();
    await update();
    rmSync(file('.page-objects/LoginPage.json'));
    const edited = read('pages/LoginPage.ts').replace('// #endregion', '// mine\n  // #endregion');
    writeFileSync(file('pages/LoginPage.ts'), edited);
    expect((await update())[0].error).toContain('is missing');
    expect(read('pages/LoginPage.ts')).toBe(edited);
    expect(await update({ force: true })).toMatchObject([{ action: 'updated' }]);
  });
});

describe('checkPages', () => {
  it('reports the locators that do not find their element on the real page', async () => {
    configureLogin();
    await update();
    pages['/login'] = '<label>Email <input></label><button>Sign in</button><button>Sign in</button><a href="/help" hidden>Help</a>';

    const [result] = await check('LoginPage');
    expect(brokenOf(result)).toEqual([['codeLocator', 'missing'], ['signInLocator', 'ambiguous']]);
    expect(result.locators.map(({ status }) => status)).toEqual(['ok', 'missing', 'ambiguous', 'hidden']);
    expect(read('pages/LoginPage.ts').split('\n')[result.locators[1].line - 1]).toContain('codeLocator');
  });

  it('checks a class that was written by hand', async () => {
    writeFileSync(file('Own.ts'), `class Own {
      email = this.page.getByLabel('Email'); inputs = this.page.locator('input'); gone = this.page.getByText('Gone');
      goto() { return this.page.goto('${base}/login'); } }`);

    const result = await checkFile(file('Own.ts'), undefined, { allowLocal: true }, dir);
    expect(result.locators.map(({ status, count }) => [status, count])).toEqual([['ok', 1], ['ok', 2], ['missing', 0]]);
    expect((await checkFile(file('Own.ts'), `${base}/missing`, { allowLocal: true }, dir)).error).toContain('HTTP 404');
  });

  it('reports a selector that no test could use', async () => {
    writeFileSync(file('Own.ts'), `class Own { ok = this.page.locator('input').first(); broken = this.page.locator('a['); own = this.page.locator('_my=a'); }`);

    const result = await checkFile(file('Own.ts'), `${base}/login`, { allowLocal: true }, dir);
    expect(result.locators.map(({ status }) => status)).toEqual(['ok', 'missing', 'skipped']);
  });

  it('accepts a generated class without locators', async () => {
    pages['/a'] = '<header><a href="/">Home</a><button>Search</button></header><p>Text</p>';
    configure({ components: { HeaderComponent: 'header' }, pages: [{ name: 'TextPage', url: `${base}/a` }] });
    await update();

    expect((await check()).map(({ error }) => error)).toEqual([undefined, undefined]);
  });

  it('does not pass when the page breaks while it is checked', async () => {
    configureLogin();
    await update();
    pages['/login'] = '<script>setInterval(() => location.reload(), 5)</script>' + '<p>text</p>'.repeat(20000);
    const [{ error, locators }] = await check();
    expect(Boolean(error) || locators.some(isBroken)).toBe(true);
  });

  it('says why a page cannot be checked', async () => {
    configureLogin();

    expect((await check())[0].error).toContain('does not exist');
    await expect(check('OtherPage')).rejects.toThrow('There is no page object "OtherPage"');
    mkdirSync(file('pages'), { recursive: true });
    writeFileSync(file('pages/OtherPage.ts'), 'export class OtherPage {}');
    await expect(check('OtherPage')).rejects.toThrow('check pages/OtherPage.ts');
  });
});

describe('settings', () => {
  const load = async (url: string, settings: object) => loadPage(url, { allowLocal: true, baseDir: dir, ...settings });

  it('open a page with a saved login', async () => {
    const cookie = { name: 'session', value: 'secret', domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' };
    const storageState = await saveLogin(dir, 'site', { cookies: [cookie], origins: [] });
    expect(storageState).toBe('.auth/site.json');
    expect(statSync(file(storageState)).mode & 0o777).toBe(0o600);
    expect(read('.auth/.gitignore')).toBe('*\n');

    expect(await load(`${base}/private`, { storageState })).toMatchObject({ html: expect.stringContaining('Secret'), warnings: [] });
    expect((await load(`${base}/private`, {})).warnings[0]).toContain('redirected to');

    writeFileSync(file(storageState), '{"cookies": "secret"');
    const error = await load(`${base}/private`, { storageState }).catch((reason: Error) => reason);
    expect(String(error)).toContain('is not a saved login');
    expect(String(error)).not.toContain('secret');
    await expect(load(`${base}/private`, { storageState: 'none.json' })).rejects.toThrow('no saved login in none.json');
  });

  it('accept an untrusted certificate only if the user wants that', async () => {
    const url = `https://localhost:${(secure.address() as AddressInfo).port}/login`;

    await expect(load(url, {})).rejects.toThrow('does not trust the certificate');
    expect((await load(url, { ignoreHTTPSErrors: true })).html).toContain('Sign in');
  });

  it('wait for an element, click and set the size of the window', async () => {
    pages['/slow'] = `<button onclick="document.body.insertAdjacentHTML('beforeend', '<dialog open><button>In dialog</button></dialog>')">Open</button>
      <script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<p id=late>' + innerWidth + '</p>'), 1200)</script>`;

    const { html } = await load(`${base}/slow`, { waitFor: '#late', click: ['text=Open'], viewport: '900x700' });
    expect(html).toContain('In dialog');
    expect(html).toMatch(/id="late">900</);
    expect((await load(`${base}/slow`, { waitFor: '#late', device: 'iPhone 15' })).html).not.toMatch(/id="late">900</);
    await expect(load(`${base}/slow`, { device: 'Phone' })).rejects.toThrow('does not know the device');
    await expect(load(`${base}/slow`, { waitFor: 'a[' })).rejects.toThrow('"a[" is not a valid selector');
  });
});
