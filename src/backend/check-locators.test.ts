import { execFileSync } from 'node:child_process';
import net, { type AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { expect as expectPage } from '@playwright/test';
import { chromium } from 'playwright';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { Language, Locator, PageSettings } from '../shared/types.js';
import { checkLocators } from './check-locators.js';
import { generatePageObject } from './generator.js';

const count = async (html: string, ...locators: Locator[]) =>
  (await checkLocators(html, locators.map((locator, i) => ({ name: `l${i}`, code: '', locator })))).map((check) => check.count);

const checkGenerated = (html: string, language: Language = 'typescript') =>
  checkLocators(html, generatePageObject(html, 'SamplePage', language).locators);

describe('checkLocators', () => {
  it('counts the matches of every kind of locator', async () => {
    const html = `
      <label>Email <input placeholder="you@example.com"></label><p data-testid="note">Hello</p>
      <button>Save</button><button>Save as</button><button hidden>Hidden</button>`;

    expect(await count(
      html,
      { method: 'getByLabel', value: 'Email' },
      { method: 'getByPlaceholder', value: 'you@' },
      { method: 'getByTestId', value: 'note' },
      { method: 'getByText', value: 'Hello' },
      { method: 'getByRole', role: 'button', value: 'Save' },
      { method: 'getByRole', role: 'button', value: 'Save', exact: true },
      { method: 'getByRole', role: 'button', value: 'Save', nth: 1 },
      { method: 'getByRole', role: 'button', value: 'Save', nth: 2 },
      { method: 'getByRole', role: 'button', value: 'Hidden' },
      { method: 'locator', value: 'button' }
    )).toEqual([1, 1, 1, 1, 2, 1, 1, 0, 0, 3]);
  });

  it('runs no scripts, sends no requests and follows no redirects', async () => {
    let connections = 0;
    const server = net.createServer((socket) => {
      connections++;
      socket.destroy();
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const html = `
        <meta http-equiv="refresh" content="0;url=${url}/refresh">
        <link rel="preconnect" href="${url}"><link rel="stylesheet" href="${url}/style.css">
        <script src="${url}/script.js"></script><img src="${url}/image.png"><iframe src="${url}/frame"></iframe>
        <button>Real</button><noscript><button>Fallback</button></noscript>
        <script>document.body.append(document.createElement('button'))</script>`;

      expect(await count(html, { method: 'locator', value: 'button' })).toEqual([1]);
      await delay(200);
      expect(connections).toBe(0);
    } finally {
      server.close();
    }
  });

  it('names the locators as in the generated class', async () => {
    const html = '<button>Sign In</button>';

    expect(await checkGenerated(html)).toEqual([
      { name: 'signInLocator', code: `getByRole('button', { name: 'Sign In' })`, count: 1 },
    ]);
    expect(await checkGenerated(html, 'python')).toEqual([
      { name: 'sign_in', code: `get_by_role("button", name="Sign In")`, count: 1 },
    ]);
  });

  it('confirms the generated locators of icon-only buttons and links', async () => {
    const checks = await checkGenerated(`
      <button title="Close"><svg><path d="M0 0"/></svg></button>
      <button title="Ignored"><img alt="Logo"></button>
      <button><img alt="Add"> item<svg><title>!</title></svg></button>
      <button><i class="icon" title="Delete"></i></button>
      <button><i class="icon" aria-label="Edit"></i></button>
      <button title="Print"><svg aria-hidden="true"><title>Hidden</title></svg></button>
      <button title="Zoom"><svg><g><title>Nested</title></g></svg></button>
      <input type="image" title="Search">
      <a href="/"><svg><title>Home</title></svg></a>
      <a href="/cart"><svg></svg></a>
      <div id="bar:1"><button><svg></svg></button><span></span><button><svg></svg></button></div>
      <div id="twice"><button></button></div><div id="twice"><button></button></div>
      <section><p><a href="/x"></a></p><p><a href="/x"></a></p></section>
      <x-bar.item role="button"></x-bar.item>`);

    expect(checks).toHaveLength(17);
    expect(checks.filter((check) => check.count !== 1)).toEqual([]);
  });

  it('confirms the locators of rows, frames and elements that are hidden at first', async () => {
    const checks = await checkGenerated(`
      <table><tr><td>Ann</td><td><button>Edit</button></td></tr><tr><td>Bob</td><td><button>Edit</button></td></tr></table>
      <iframe title="Card" srcdoc="<button>Pay</button>"></iframe>
      <dialog id="d"><button>Edit</button></dialog><p data-pog-state="hidden"><button>Save</button></p><button>Save</button>`);

    expect(checks.map(({ name, count, hidden }) => [name, count, hidden])).toEqual([
      ['editInRowLocator', 1, undefined], ['payLocator', 1, undefined], ['editLocator', 1, true],
      ['saveLocator', 1, true], ['save1Locator', 1, undefined],
    ]);
  });

  // The number of matches alone does not show that a locator finds another element than the one it was made for
  it.each<[string, string, PageSettings?]>([
    ['the text of a control that is also in other elements', '<table><tr><td>10</td><td>2010</td></tr></table><div role="combobox" data-uid="a">10</div>'],
    ['the text of a control that is also in options and other controls', `
      <select data-uid="a"><option>Row</option><option>Two</option></select><a href="/" data-uid="b"><span>Row</span> one</a>
      <button aria-hidden="true" data-uid="c">Row</button>`],
    ['a name that another field gets from its placeholder', '<label>Email <input data-uid="a" name="x"></label><input placeholder="Email" data-uid="b">', { prefer: ['role'] }],
    ['a name that a field of another type has as well', '<label>PIN <input data-uid="a" name="x"></label><label>PIN <input type="password" data-uid="b" name="y"></label>', { prefer: ['role'] }],
    ['a label with just a list in a web component', '<x-card><template shadowrootmode="open"><label><select data-uid="a"><option>1</option></select></label></template></x-card>'],
    ['rows with aria-hidden', `<ul aria-hidden="true"><li>One <input placeholder="Amount" data-uid="a"></li><li>Two <input placeholder="Amount" data-uid="b"></li></ul>`],
    ['a submit button with an empty value', '<input type="submit" value="" data-uid="a"><input type="submit" data-uid="b">'],
    ['equal elements inside and outside of web components', `
      <x-card><template shadowrootmode="open"><button data-uid="a">Buy</button></template></x-card>
      <x-card><template shadowrootmode="open"><button data-uid="b">Buy</button></template></x-card><button data-uid="c">Buy</button>`],
    ['a frame that shares its id', '<p id="pay"></p><iframe id="pay" title="Card" srcdoc="<button data-uid=a>Pay</button>"></iframe>'],
    ['an attribute with line breaks', '<button name="a&#10;b&#12;c" data-uid="a"></button>'],
  ])('confirms that the locators find the right element: %s', async (_, html, settings) => {
    const { locators } = generatePageObject(html, 'SamplePage', 'typescript', { settings });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      const found = [];
      for (const { code } of locators) {
        const locator = new Function('page', `return page.${code}`)(page);
        found.push(...(await locator.evaluateAll((elements: Element[]) => elements.map((el) => el.getAttribute('data-uid')))));
      }
      expect(found).toEqual([...html.matchAll(/data-uid="?(\w)/g)].map((match) => match[1]));
      const checks = await checkLocators(html, locators);
      expect(checks.map(({ count }) => count)).toEqual(locators.map(() => 1));
    } finally {
      await browser.close();
    }
  });

  it('explains how to install a missing browser', () => {
    const script = `import { checkLocators } from './src/backend/check-locators.ts';
      checkLocators('<p>', []).catch((error) => console.log(error.constructor.name, error.message));`;
    const output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '/nonexistent' },
    });

    expect(output).toMatch(/BrowserUnavailableError Chromium is not installed. Run "npx playwright@[\d.]+ install chromium"/);
  });
});

describe('TypeScript example test', () => {
  /** Runs the generated example test against the HTML and returns the titles of its tests. */
  async function runExample(html: string): Promise<string[]> {
    const { code, exampleTest } = generatePageObject(html, 'SamplePage');
    const load = (source: string, modules: Record<string, unknown>) => {
      const module = { exports: {} };
      const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, useDefineForClassFields: false };
      const { outputText } = ts.transpileModule(source, { compilerOptions });
      new Function('module', 'exports', 'require', outputText)(module, module.exports, (name: string) => modules[name]);
      return module.exports;
    };

    const tests: { title: string; body: () => Promise<void> }[] = [];
    let beforeEach = async (_: object) => {};
    const test = Object.assign((title: string, body: () => Promise<void>) => tests.push({ title, body }), {
      describe: (_: string, body: () => void) => body(),
      beforeEach: (body: typeof beforeEach) => (beforeEach = body),
    });
    load(exampleTest, { '@playwright/test': { test, expect: expectPage }, '../pages/SamplePage': load(code, {}) });

    const browser = await chromium.launch();
    try {
      for (const { body } of tests) {
        const page = await browser.newPage();
        page.setDefaultTimeout(3000);
        await page.route('https://example.com/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
        await beforeEach({ page });
        await body();
      }
    } finally {
      await browser.close();
    }
    return tests.map(({ title }) => title).slice(1);
  }

  const inputTypes = ['text', 'email', 'number', 'date', 'datetime-local', 'month', 'week', 'time', 'color', 'url', 'tel', 'password', 'search'];

  it.each([
    ['fields', inputTypes.map((type) => `<input type="${type}" name="${type}">`), ['should fill the field']],
    ['textareas', ['<textarea name="note"></textarea>'], ['should fill the field']],
    ['choices', ['<input type="checkbox" name="a">', '<input type="radio" name="b">'], ['should check the option']],
    ['selects', ['<select name="s"><option>One</option></select>'], ['should select an option']],
    ['other inputs', ['<input type="range" name="r">', '<input type="file" name="f">'], ['should be enabled']],
    ['buttons with text', [`<button> It's\n <b>fine</b></button>`], ['should click the element', 'should verify text content']],
    ['buttons without text', ['<button title="Close">&nbsp;</button>', '<input type="submit">'], ['should click the element']],
  ])('passes for %s', async (_, snippets, titles) => {
    for (const html of snippets) {
      expect(await runExample(html), html).toEqual(titles);
    }
  }, 60_000);
});
