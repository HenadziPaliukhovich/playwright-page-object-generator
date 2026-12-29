import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { Language, PageSettings } from '../shared/types.js';
import { generatePageObject } from './generator.js';

const LOGIN_FORM = `
  <form>
    <label for="email">Email</label>
    <input id="email" type="email" />
    <input id="password" type="password" placeholder="Your &quot;secret&quot; it's" />
    <button type="submit">Sign In</button>
  </form>`;

const manyInputs = Array.from({ length: 101 }, (_, i) => `<input type="text" id="field-${i}" />`).join('');

/** Type-checks the generated class and example test against the real Playwright types. */
function typeCheck(className: string, code: string, exampleTest: string): string[] {
  const root = path.resolve('generated-virtual');
  const files = new Map([
    [path.join(root, 'pages', `${className}.ts`), code],
    [path.join(root, 'tests', `${className}.spec.ts`), exampleTest],
  ]);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile, directoryExists } = host;
  host.fileExists = (f) => files.has(path.normalize(f)) || fileExists(f);
  host.readFile = (f) => files.get(path.normalize(f)) ?? readFile(f);
  host.directoryExists = (d) => path.normalize(d).startsWith(root) || directoryExists!(d);
  host.getSourceFile = (f, version, ...rest) => {
    const text = files.get(path.normalize(f));
    return text === undefined ? getSourceFile(f, version, ...rest) : ts.createSourceFile(f, text, version);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

/** Loads the generated CommonJS class with a page that records the calls made on it. */
function loadJavaScript(code: string): any {
  const recorder = (calls: string): any =>
    new Proxy({}, {
      get: (_, key) => (...args: any[]) =>
        key === 'toString' ? calls : recorder(`${calls}.${String(key)}(${args.map((arg) => JSON.stringify(arg)).join(', ')})`),
    });
  const module: any = { exports: {} };
  new Function('module', 'require', code)(module, () => ({}));
  return new module.exports(recorder('page'));
}

/** Parses class and test with ast.parse, then reads every property of the class with a recording page. */
function runPython(className: string, code: string, exampleTest: string): Record<string, string> {
  const script = `
import ast, json, sys, types
class_name, code, test = json.load(sys.stdin)
ast.parse(test)
tree = ast.parse(code)
defined = [n.name for n in tree.body[-1].body]
assert len(defined) == len(set(defined)), "duplicate members"
sys.modules["playwright"] = types.ModuleType("playwright")
api = sys.modules["playwright.sync_api"] = types.ModuleType("playwright.sync_api")
api.Page = object
class Recorder:
    def __init__(self, calls): self.calls = calls
    def __getattr__(self, name):
        def call(*args, **kwargs):
            shown = [repr(a) for a in args] + [f"{k}={v!r}" for k, v in kwargs.items()]
            return Recorder(f"{self.calls}.{name}({', '.join(shown)})")
        return call
scope = {}
exec(code, scope)
cls = scope[class_name]
page_object = cls(Recorder("page"))
props = [n for n, v in vars(cls).items() if isinstance(v, property)]
print(json.dumps({n: getattr(page_object, n).calls for n in props}))
`;
  const input = JSON.stringify([className, code, exampleTest]);
  return JSON.parse(execFileSync('python3', ['-c', script], { input, encoding: 'utf8' }));
}

/** Generates all three languages and verifies that each output is valid. */
function generateAndCheck(html: string, className = 'SamplePage') {
  const typescript = generatePageObject(html, className, 'typescript');
  const javascript = generatePageObject(html, className, 'javascript');
  const python = generatePageObject(html, className, 'python');

  expect(typeCheck(className, typescript.code, typescript.exampleTest)).toEqual([]);
  new Function('require', javascript.exampleTest);
  const pageObject = loadJavaScript(javascript.code);
  const names = Object.keys(pageObject).filter((name) => name !== 'page');
  const locators = Object.fromEntries(names.map((name) => [name, pageObject[name]().toString()]));
  const properties = runPython(className, python.code, python.exampleTest);
  expect(Object.keys(properties)).toHaveLength(typescript.locatorsGenerated);
  expect(names).toHaveLength(typescript.locatorsGenerated);

  return { typescript, javascript, python, pageObject, locators, properties };
}

describe('generated output', () => {
  it('uses the Playwright API of each language', () => {
    const { typescript, locators, properties } = generateAndCheck(LOGIN_FORM);

    expect(typescript.code).toContain(`signInLocator = () => this.page.getByRole('button', { name: 'Sign In' });`);
    expect(locators.emailLocator).toBe('page.getByLabel("Email")');
    expect(properties).toMatchObject({
      email: `page.get_by_label('Email')`,
      password: `page.get_by_placeholder('Your "secret" it\\'s')`,
      sign_in: `page.get_by_role('button', name='Sign In')`,
    });
  });

  it('passes Python locators, not callables, to the helper methods', () => {
    const { code, exampleTest } = generatePageObject(LOGIN_FORM, 'LoginPage', 'python');

    expect(code).toContain('def click(self, locator):\n        locator.click()');
    expect(exampleTest).toContain('from pages.login_page import LoginPage');
    expect(exampleTest).toMatch(/page_obj\.fill_form\(\n        email="user@example.com",/);
    expect(exampleTest).toMatch(/expect\(page_obj\.(email|sign_in)\)\.to_be_visible\(\)/);
  });

  it('is valid when nothing was found', () => {
    const { typescript } = generateAndCheck('<p>Nothing here</p>');

    expect(typescript.warnings.join()).toContain('No interactive elements');
  });

  it('keeps the example test valid when getters are skipped for large pages', () => {
    const { typescript } = generateAndCheck(manyInputs);

    expect(typescript.code).not.toContain('  get ');
    expect(typescript.locatorsGenerated).toBe(101);
  });
});

describe('element names', () => {
  it('transliterates Cyrillic text', () => {
    const { locators, properties } = generateAndCheck('<button>Войти</button><button>Создать счёт</button>');

    expect(locators).toEqual({
      voytiLocator: 'page.getByRole("button", {"name":"Войти"})',
      sozdatSchetLocator: 'page.getByRole("button", {"name":"Создать счёт"})',
    });
    expect(Object.keys(properties)).toEqual(['voyti', 'sozdat_schet']);
  });

  it('falls back to a generic name when no identifier can be derived', () => {
    const { locators } = generateAndCheck('<button>登录</button><button>→</button><button>Zurück</button>');

    expect(Object.keys(locators)).toEqual(['element0Locator', 'element1Locator', 'zuruckLocator']);
  });

  it('does not collide with class members or keywords', () => {
    const words = [
      'page', 'click', 'fill', 'select', 'get-text', 'is-visible', 'is-checked', 'check', 'uncheck',
      'constructor', 'property', 'self', 'class', 'from', 'None', 'import', 'my', 'my-locator', 'locator', '1', '2-fa',
    ];
    const { pageObject, properties } = generateAndCheck(words.map((w) => `<button id="${w}">${w}</button>`).join(''));

    expect(pageObject.page).toBeDefined();
    expect(pageObject.pageElement.toString()).toBe('page.getByRole("button", {"name":"page"})');
    expect(typeof pageObject.click).toBe('function');
    expect(properties).toHaveProperty('page_element');
    expect(properties).toHaveProperty('property_element');
  });

  it('keeps names unique', () => {
    const { locators } = generateAndCheck('<a href="/" id="item">A</a><a href="/" id="item!">B</a><a href="/" id="item1">C</a>');

    expect(Object.keys(locators)).toEqual(['itemLocator', 'item1Locator', 'item2Locator']);
  });

  it('keeps names that end with "locator" the same in the class, the form methods and the list of elements', () => {
    const html = '<form><input id="city" type="text"><input id="store-locator" type="text"><button id="submit-locator">Go</button></form>';
    const result = generatePageObject(html, 'FindPage');
    expect(result.elements.map(({ name }) => name)).toEqual(['city', 'storeLocator', 'submitLocator']);
    expect(typeCheck('FindPage', result.code, result.exampleTest)).toEqual([]);
    // The web app sends all names back when it saves a class
    const names = Object.fromEntries(result.elements.map(({ id, name }) => [id, name]));
    expect(generatePageObject(html, 'FindPage', 'typescript', { names }).code).toBe(result.code);

    const other = html.replace('city', 'store');
    const python = generatePageObject(other, 'FindPage', 'python');
    expect(python.elements.map(({ name }) => name)).toEqual(['store', 'store_locator', 'submit_locator']);
    expect(python.code).toContain('def fill_form(self, *, store=None, store_locator=None):');
    expect(python.code).toContain('self.store_locator.fill(store_locator)');
    expect(python.code).toContain('self.submit_locator.click()');
    expect(python.exampleTest).toContain('store_locator="test value"');
    const pythonNames = Object.fromEntries(python.elements.map(({ id, name }) => [id, name]));
    expect(generatePageObject(other, 'FindPage', 'python', { names: pythonNames }).code).toBe(python.code);
  });

  it('gives a component another member if its short name is reserved', () => {
    const html = '<header><a href="/a">A</a></header><button>Go</button>';
    const code = (name: string, language: Language) =>
      generatePageObject(html, 'HomePage', language, { settings: { components: { [name]: 'header' } } }).code;

    expect(code('PageComponent', 'typescript')).toContain('get pageComponent() {');
    expect(code('ImportComponent', 'python')).toContain('def import_component(self):');
    expect(code('ImportComponent', 'typescript')).toContain('get import() {');
  });

  it('avoids Python module names that cannot be imported', () => {
    const { python, typescript } = generateAndCheck('<button>Go</button>', 'Import');

    expect(python.exampleTest).toContain('from pages.import_page import Import');
    expect(python.projectStructure).toContain('import_page.py');
    expect(python.fileName).toBe('import_page.py');
    expect(typescript.fileName).toBe('Import.ts');
  });
});

describe('element coverage', () => {
  it('handles every visible input type', () => {
    const { typescript, locators } = generateAndCheck(`
      <input name="plain" />
      <input type="tel" name="phone" />
      <input type="COLOR" />
      <input type="submit" />
      <input type="button" value="Cancel" />
      <input type="hidden" name="csrf" />`);

    expect(typescript.warnings).toEqual([]);
    expect(locators).toEqual({
      plainLocator: 'page.locator("[name=\\"plain\\"]")',
      phoneLocator: 'page.locator("[name=\\"phone\\"]")',
      element2Locator: 'page.locator("input[type=\\"color\\"]")',
      submitLocator: 'page.getByRole("button", {"name":"Submit"})',
      cancelLocator: 'page.getByRole("button", {"name":"Cancel"})',
    });
  });

  it('recognises wrapping labels, aria-label and aria-labelledby', () => {
    const { locators } = generateAndCheck(`
      <label>Phone <input type="tel" /></label>
      <label>Country <select><option>France</option></select></label>
      <input aria-label="Coupon" />
      <span id="hint">Amount</span><input aria-labelledby="hint" />`);

    expect(Object.values(locators)).toEqual([
      'page.getByLabel("Phone")',
      'page.getByLabel("Country")',
      'page.getByLabel("Coupon")',
      'page.getByLabel("Amount")',
    ]);
  });

  it('keeps identical elements, tells them apart by position and warns', () => {
    const { typescript, locators, properties } = generateAndCheck('<button>Delete</button><button>Delete</button>');

    expect(locators).toEqual({
      deleteLocator: 'page.getByRole("button", {"name":"Delete"}).nth(0)',
      delete1Locator: 'page.getByRole("button", {"name":"Delete"}).nth(1)',
    });
    expect(properties.delete1).toBe(`page.get_by_role('button', name='Delete').nth(1)`);
    expect(typescript.warnings).toHaveLength(1);
    expect(typescript.warnings[0]).toContain('2 locator(s)');
  });

  it('prefers a unique attribute over a position', () => {
    const { typescript, locators } = generateAndCheck(`
      <button id="delete-1">Delete</button><button id="2:x">Delete</button>
      <input type="radio" name="plan" value="free" /><input type="radio" name="plan" value="pro" />`);

    expect(typescript.warnings).toEqual([]);
    expect(Object.values(locators)).toEqual([
      'page.locator("#delete-1")',
      'page.locator("[id=\\"2:x\\"]")',
      'page.locator("[name=\\"plan\\"][value=\\"free\\"]")',
      'page.locator("[name=\\"plan\\"][value=\\"pro\\"]")',
    ]);
  });

  it('uses exact matching when another element contains the same text', () => {
    const { locators, properties } = generateAndCheck('<button>Save</button><button>Save as</button>');

    expect(locators.saveLocator).toBe('page.getByRole("button", {"name":"Save","exact":true})');
    expect(locators.saveAsLocator).toBe('page.getByRole("button", {"name":"Save as"})');
    expect(properties.save).toBe(`page.get_by_role('button', name='Save', exact=True)`);
  });
});

describe('icon-only buttons and links', () => {
  it('uses the image alt, the SVG title or the title as the name', () => {
    const { typescript, locators, properties } = generateAndCheck(`
      <button title="Close"><svg><path d="M0 0"/></svg></button>
      <button title="Ignored"><img alt="Logo" /></button>
      <a href="/"><svg><title>Home</title></svg></a>`);

    expect(typescript.warnings).toEqual([]);
    expect(locators).toEqual({
      closeLocator: 'page.getByRole("button", {"name":"Close"})',
      logoLocator: 'page.getByRole("button", {"name":"Logo"})',
      homeLocator: 'page.getByRole("link", {"name":"Home"})',
    });
    expect(properties.close).toBe(`page.get_by_role('button', name='Close')`);
  });

  it('falls back to scoped CSS with a warning', () => {
    const { typescript, python, locators } = generateAndCheck(`
      <a href="/cart"><svg></svg></a>
      <div id="toolbar"><p><button><svg></svg></button><button><svg></svg></button></p></div>
      <main><button><svg></svg></button></main>`);

    expect(Object.values(locators)).toEqual([
      'page.locator("a[href=\\"/cart\\"]")',
      'page.locator("#toolbar > p > button:nth-of-type(1)")',
      'page.locator("#toolbar > p > button:nth-of-type(2)")',
      'page.locator("body > main > button")',
    ]);
    expect(typescript.warnings).toHaveLength(1);
    expect(typescript.warnings[0]).toContain('4 button(s) or link(s)');
    expect(typescript.warnings[0]).toContain('element0Locator, element1Locator');
    expect(python.warnings[0]).toContain('element0, element1');
  });
});

describe('repeated and hidden elements', () => {
  const locatorsOf = (html: string) => generatePageObject(html, 'SamplePage').locators.map(({ code }) => code);

  it('takes the text of the row as a parameter for controls that repeat in every row', () => {
    const rows = ['Ann', 'Anna', 'Bob'].map((name) => `<tr><td>${name}</td><td><button>Edit</button></td></tr>`).join('');
    const typescript = generatePageObject(`<table>${rows}</table>`, 'UsersPage');
    const javascript = generatePageObject(`<table>${rows}</table>`, 'UsersPage', 'javascript');
    const python = generatePageObject(`<table>${rows}</table>`, 'UsersPage', 'python');

    expect(typescript).toMatchObject({ elementCount: 3, locatorsGenerated: 1, warnings: [] });
    expect(typescript.code).toContain(
      `editInRowLocator = (rowText: string | RegExp) => this.page.getByRole('row').filter({ hasText: rowText }).getByRole('button', { name: 'Edit' });`
    );
    // "Ann" is also part of "Anna"
    expect(typescript.exampleTest).toContain(`editInRowLocator('Anna')).toBeVisible()`);
    expect(typeCheck('UsersPage', typescript.code, typescript.exampleTest)).toEqual([]);
    expect(loadJavaScript(javascript.code).editInRowLocator('Bob').toString()).toContain('{"hasText":"Bob"}');
    expect(python.code).toContain('def edit_in_row(self, row_text):\n        return self.page.get_by_role("row").filter(has_text=row_text)');
  });

  it('keeps positions for rows that have the same text', () => {
    expect(locatorsOf('<ul><li><button>Go</button></li><li><button>Go</button></li></ul>')).toEqual([
      `getByRole('button', { name: 'Go' }).nth(0)`,
      `getByRole('button', { name: 'Go' }).nth(1)`,
    ]);
  });

  it('searches in the closest part of the page that tells equal elements apart', () => {
    expect(locatorsOf(`
      <header><button>Save</button></header>
      <div id="list"><button>Save</button></div>
      <div role="dialog" aria-label="Rename"><button>Save</button></div>
      <div role="dialog" aria-label="Move"><button>Save</button></div>`)).toEqual([
      `locator('header').getByRole('button', { name: 'Save' })`,
      `locator('#list').getByRole('button', { name: 'Save' })`,
      `locator('[role="dialog"][aria-label="Rename"]').getByRole('button', { name: 'Save' })`,
      `locator('[role="dialog"][aria-label="Move"]').getByRole('button', { name: 'Save' })`,
    ]);
  });

  it('does not count hidden elements for the position of visible ones', () => {
    const { locators, exampleTest } = generatePageObject(
      '<div hidden><button>Save</button></div><button>Save</button><dialog><button>OK</button></dialog>', 'SamplePage'
    );

    expect(locators.map(({ code, hidden }) => [code, hidden])).toEqual([
      [`getByRole('button', { name: 'Save' }).nth(0)`, true],
      [`getByRole('button', { name: 'Save' })`, undefined],
      [`getByRole('button', { name: 'OK' })`, true],
    ]);
    expect(exampleTest).toContain('save1Locator()).toBeVisible()');
    expect(exampleTest).not.toContain('okLocator');
  });

  it('ignores ids that change on every page load', () => {
    expect(locatorsOf('<label for=":r1:">City</label><input id=":r1:"><input id="mui-12" name="zip">')).toEqual([
      `getByLabel('City')`,
      `locator('[name="zip"]')`,
    ]);
  });

  it('does not use or save links with values that belong to one session', () => {
    const { code, files } = generatePageObject(`
      <a href="/logout?lang=en&csrf_token=s3cret">Log out</a><a href="/export?access_token=s3cret"><svg></svg></a><a href="/items?author=5">Item</a>
      <iframe src="/card?session=s3cret" srcdoc="<button>Pay</button>"></iframe><iframe src="/map?zoom=1" srcdoc="<button>Zoom</button>"></iframe>`, 'SamplePage');

    expect(JSON.stringify(files)).not.toContain('s3cret');
    expect(JSON.stringify(files)).toContain('/items?author=5');
    expect(code).toContain(`frameLocator('iframe[src="/map?zoom=1"]')`);
  });

  it('finds elements in frames', () => {
    const html = `<input name="a"><iframe title="Card" srcdoc="<input name='a'><iframe id='deep' srcdoc='<button>Pay</button>'></iframe>"></iframe>`;

    expect(locatorsOf(html)).toEqual([
      `locator('[name="a"]')`,
      `frameLocator('iframe[title="Card"]').locator('[name="a"]')`,
      `frameLocator('iframe[title="Card"]').frameLocator('#deep').getByRole('button', { name: 'Pay' })`,
    ]);
    expect(generatePageObject(html, 'SamplePage', 'python').code).toContain(
      `self.page.frame_locator("iframe[title=\\"Card\\"]").locator("[name=\\"a\\"]")`
    );
  });
});

describe('form methods', () => {
  it('leaves the checkboxes of table rows out of the example test, because filters can hide the rows', () => {
    const row = (name: string) => `<tr><td><input type="checkbox" aria-label="Select ${name}"></td><td>${name}</td></tr>`;
    const table = `<table><tbody>${row('Laptop')}${row('Tablet')}</tbody></table>`;
    const testOf = (html: string) => generatePageObject(html, 'SamplePage').exampleTest;

    const { code, exampleTest } = generatePageObject(`<label>Category <select><option>Phones</option></select></label>${table}`, 'SamplePage');
    expect(code).toContain('selectLaptop?: boolean;');
    expect(exampleTest).toContain(`category: 'Phones',`);
    expect(exampleTest).not.toContain('selectLaptop: true');
    // Without other fields there is nothing that could hide them
    expect(testOf(table)).toContain('selectLaptop: true');
  });

  const FORMS = `
    <form id="login"><input name="user"><input type="checkbox" name="stay"><button>Go</button></form>
    <form name="orderForm">
      <input type="radio" name="plan" value="free"><input type="radio" name="plan" value="pro">
      <select name="size"><option value="">-</option><option value="L">Large</option></select>
      <input type="file" name="photo"><input name="fixed" readonly><button>Cancel</button><button>Order</button>
    </form>`;

  it('fills and submits every form', () => {
    const { typescript, javascript, python } = generateAndCheck(FORMS);

    for (const { code } of [typescript, javascript]) {
      expect(code).toContain('if (data.stay !== undefined) await this.stayLocator().setChecked(data.stay);');
      expect(code).toContain('if (data.planPro) await this.planProLocator().check();');
      expect(code).toContain('if (data.size !== undefined) await this.sizeLocator().selectOption(data.size);');
      expect(code).toContain('if (data.photo !== undefined) await this.photoLocator().setInputFiles(data.photo);');
      expect(code).toContain('async submitLoginForm() {\n    await this.goLocator().click();');
      expect(code).toContain('async submitOrderForm() {\n    await this.orderLocator().click();');
      expect(code).not.toContain('data.fixed');
    }
    expect(python.code).toContain('def fill_login_form(self, *, user=None, stay=None):');
    expect(python.code).toContain('def submit_order_form(self):\n        self.order.click()');
  });

  it('are not submitted by the example test', () => {
    const { typescript } = generateAndCheck('<form action="/logout"><button>Log out</button></form><button type="button">Menu</button>');

    expect(typescript.exampleTest).toContain('click(pageSamplePage.menuLocator)');
    expect(typescript.exampleTest).not.toContain('click(pageSamplePage.logOutLocator)');
  });

  it('does not collide with elements of the same name', () => {
    const { typescript, python } = generateAndCheck('<form id="fill-form"><input id="fill-form"><button id="submitForm">Go</button></form>');

    expect(typescript.code).toContain('async fillForm2(data');
    expect(python.code).toContain('def submit_form2(self)');
  });
});

describe('options', () => {
  const HTML = '<button>One</button><button>Two</button><button>Three</button>';

  it('renames and excludes elements', () => {
    const { code, exampleTest, elements, locatorsGenerated } =
      generatePageObject(HTML, 'SamplePage', 'typescript', { names: { 1: 'second' }, exclude: [0] });

    expect(locatorsGenerated).toBe(2);
    expect(code).toContain(`secondLocator = () => this.page.getByRole('button', { name: 'Two' });`);
    expect(code + exampleTest).not.toContain('oneLocator');
    expect(elements.map(({ id, name, included }) => [id, name, included])).toEqual([
      [0, 'one', false], [1, 'second', true], [2, 'three', true],
    ]);
  });

  it.each([
    ['two words', 'cannot be used as a name'], ['', 'cannot be used as a name'], ['click', 'reserved'], ['three', 'used by two elements'],
  ])('rejects the name "%s"', (name, message) => {
    expect(() => generatePageObject(HTML, 'SamplePage', 'typescript', { names: { 0: name } })).toThrow(message);
  });

  it('opens the address of the page in the example test', () => {
    const pageUrl = `http://localhost:3000/it's?q="x"`;
    const typescript = generatePageObject(HTML, 'SamplePage', 'typescript', { pageUrl });
    const python = generatePageObject(HTML, 'SamplePage', 'python', { pageUrl });

    expect(typescript.code).toContain(`goto(url = 'http://localhost:3000/it\\'s?q="x"')`);
    expect(python.code).toContain(`goto(self, url="http://localhost:3000/it's?q=\\"x\\"")`);
    expect(typescript.code + typescript.exampleTest).not.toContain('example.com');
  });
});

describe('settings', () => {
  const generate = (html: string, settings: PageSettings, language: Language = 'typescript') =>
    generatePageObject(html, 'SamplePage', language, { settings });
  const codes = (html: string, settings: PageSettings = {}) => generate(html, settings).locators.map(({ code }) => code);

  it('finds the test id attribute in any case, as the browser does', () => {
    const { code } = generatePageObject('<button data-testId="go">Go</button>', 'SamplePage', 'typescript', { settings: { testIdAttribute: 'data-testId' } });
    expect(code).toContain(`getByTestId('go')`);
  });

  it('uses another test id attribute, also in the tests', () => {
    const html = '<button data-qa="go">Go</button><section data-qa="box"><button>Edit</button></section><button>Edit</button>';
    const typescript = generate(html, { testIdAttribute: 'data-qa' });

    expect(typescript.locators.map(({ code }) => code)).toEqual([
      `getByTestId('go')`, `locator('[data-qa="box"]').getByRole('button', { name: 'Edit' })`, `getByRole('button', { name: 'Edit' }).nth(1)`,
    ]);
    expect(typescript.exampleTest).toContain(`testIdAttribute: 'data-qa',`);
    expect(typeCheck('SamplePage', typescript.code, typescript.exampleTest)).toEqual([]);
    expect(generate(html, { testIdAttribute: 'data-qa' }, 'python').exampleTest).toContain('set_test_id_attribute("data-qa")');
    expect(generate(html, {}).warnings.join()).toContain('The page has data-qa attributes');
  });

  it('prefers the kinds of locators that the user wants', () => {
    const html = '<label>Mail <input id="mail" type="email" placeholder="you@x" data-testid="m"></label>';

    expect(codes(html)).toEqual([`getByTestId('m')`]);
    expect(codes(html, { prefer: ['role'] })).toEqual([`getByRole('textbox', { name: 'Mail' })`]);
    expect(codes(html, { prefer: ['css', 'role'] })).toEqual([`locator('#mail')`]);
    expect(codes(html, { prefer: ['placeholder'] })).toEqual([`getByPlaceholder('you@x')`]);
  });

  it('adds the kind of element to the names', () => {
    const { elements } = generate(
      '<button>Save</button><button id="ok-button">OK</button><a href="/">Home</a><input name="mail"><select name="size"></select><div role="tab">All</div>',
      { naming: 'typed' }
    );

    expect(elements.map(({ name }) => name)).toEqual(['saveButton', 'okButton', 'homeLink', 'mailInput', 'sizeSelect', 'allTab']);
  });

  it('limits the class to a part of the page', () => {
    const html = '<button>Save</button><dialog open><button>Save</button><p><button><svg></svg></button></p></dialog>';

    expect(codes(html, { within: 'dialog' })).toEqual([
      `locator('dialog').getByRole('button', { name: 'Save' })`, `locator('dialog').locator(':scope > p > button')`,
    ]);
    expect(() => generate(html, { within: '#missing' })).toThrow('"#missing" matches nothing');
  });

  it('suggests classes for the parts that pages share', () => {
    const { parts } = generate(`
      <header><nav><a href="/a">A</a><a href="/b">B</a></nav></header><main><nav><a href="/1">1</a><a href="/2">2</a></nav></main>
      <nav aria-label="Side menu"><a href="/c">C</a><a href="/d">D</a></nav><footer><a href="/e">E</a></footer>`, {});

    expect(parts).toEqual([
      { name: 'HeaderComponent', selector: 'header', count: 2 },
      { name: 'SideMenuNavComponent', selector: 'nav[aria-label="Side menu"]', count: 2 },
    ]);
  });

  it('opens the page in the example test as it was loaded', () => {
    const settings: PageSettings = {
      device: 'iPhone 15', viewport: '390x800', ignoreHTTPSErrors: true, storageState: '.auth/shop.json', click: ['text=Open'],
    };
    const typescript = generate('<button>Open</button>', settings);
    const python = generate('<button>Open</button>', settings, 'python');

    for (const text of [`...devices['iPhone 15'],`, 'width: 390, height: 800', 'ignoreHTTPSErrors: true', `storageState: '.auth/shop.json'`, `locator('text=Open')`]) {
      expect(typescript.exampleTest).toContain(text);
    }
    expect(typeCheck('SamplePage', typescript.code, typescript.exampleTest)).toEqual([]);
    expect(runPython('SamplePage', python.code, python.exampleTest)).toHaveProperty('open');
    expect(python.exampleTest).toContain('"storage_state": ".auth/shop.json",');
  });
});

describe('web components and cards', () => {
  const locatorsOf = (html: string) => generatePageObject(html, 'SamplePage').locators.map(({ name, code }) => [name, code]);

  it('finds controls in open shadow roots, with names from the page', () => {
    expect(locatorsOf(`
      <x-button><template shadowrootmode="open"><button part="base"><slot></slot></button></template>Send</x-button>
      <x-input id="mail"><template shadowrootmode="open"><label for="input"><slot name="label">?</slot></label><input id="input"></template><b slot="label">E-mail</b></x-input>
      <x-input><template shadowrootmode="open"><label for="input">City</label><input id="input"></template></x-input>
      <x-closed><template shadowrootmode="closed"><button>Closed</button></template></x-closed>`)).toEqual([
      ['sendLocator', `getByRole('button', { name: 'Send' })`],
      ['mailLocator', `getByRole('textbox', { name: 'E-mail' })`],
      ['cityLocator', `getByLabel('City')`],
    ]);
  });

  it('takes the text of a card as a parameter', () => {
    const card = (name: string) => `<div class="col-4 product-card"><h3>${name}</h3><button>Add to cart</button></div>`;

    expect(locatorsOf(`<div class="card">${card('Boot')}${card('Boots')}</div>`)).toEqual([
      ['addToCartInRowLocator', `locator('.product-card').filter({ hasText: rowText }).getByRole('button', { name: 'Add to cart' })`],
    ]);
    expect(locatorsOf(card('Boot').repeat(2))).toEqual([
      ['addToCartLocator', `getByRole('button', { name: 'Add to cart' }).nth(0)`],
      ['addToCart1Locator', `getByRole('button', { name: 'Add to cart' }).nth(1)`],
    ]);
  });

  it('separates the parts of a name like the browser', () => {
    expect(locatorsOf('<a href="/1"><div>Boot</div><div>$20</div></a><a href="/2"><span>In</span><b>side</b></a>')).toEqual([
      ['boot20Locator', `getByRole('link', { name: 'Boot $20' })`], ['insideLocator', `getByRole('link', { name: 'Inside' })`],
    ]);
  });
});

describe('setup guide', () => {
  it('runs the tests with a command that exists after "npm init -y"', () => {
    const { projectStructure } = generatePageObject(LOGIN_FORM, 'LoginPage');

    expect(projectStructure).toContain('npx playwright test LoginPage');
    expect(projectStructure).not.toMatch(/npm (run )?test/);
  });
});
