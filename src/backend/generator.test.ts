import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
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
api = sys.modules["playwright.async_api"] = types.ModuleType("playwright.async_api")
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

    expect(code).toContain('async def click(self, locator):\n        await locator.click()');
    expect(exampleTest).toContain('from pages.login_page import LoginPage');
    expect(exampleTest).toMatch(/page_obj\.is_visible\(page_obj\.(email|sign_in)\)/);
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

describe('setup guide', () => {
  it('runs the tests with a command that exists after "npm init -y"', () => {
    const { projectStructure } = generatePageObject(LOGIN_FORM, 'LoginPage');

    expect(projectStructure).toContain('npx playwright test LoginPage');
    expect(projectStructure).not.toMatch(/npm (run )?test/);
  });
});
