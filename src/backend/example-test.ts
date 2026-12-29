import type { Language, PageSettings } from '../shared/types.js';
import { closestForm, isSubmitButton, type Form, type FormField } from './forms.js';
import { EXAMPLE_URL, pythonCase, pythonModuleName, quote, snakeCase } from './code.js';
import { ancestors, getAttr, getText, isElement, walk } from './dom.js';
import type { ElementInfo, Locators } from './generator.js';

const MAX_VISIBLE_CHECKS = 5;

// Values that the browser accepts for inputs with a fixed format
const SAMPLE_VALUES: Record<string, string> = {
  color: '#336699',
  date: '2025-01-31',
  'datetime-local': '2025-01-31T12:30',
  email: 'user@example.com',
  month: '2025-01',
  number: '1',
  range: '0',
  tel: '+1 555 0100',
  time: '12:30',
  url: 'https://example.com',
  week: '2025-W05',
};

type Value = string | boolean;

/** Writes the lines of a test, given the names used in the class. */
interface Writer {
  action(method: string, name: string, value?: Value): string;
  expectation(name: string, matcher: string, value?: string, rowText?: string): string;
  fillForm(method: string, values: [name: string, value: Value][]): string[];
  comment(text: string): string;
}

interface ExampleTest {
  title: string;
  lines: string[];
}

export function buildExampleTest(
  className: string, locators: Locators, forms: Form[], language: Language, pageUrl: string | undefined,
  settings: PageSettings = {}
): string {
  const tests = buildTests(locators, forms, language === 'python' ? pythonWriter : scriptWriter(`page${className}`));
  const note = pageUrl ? [] : [`Replace '${EXAMPLE_URL}' in the goto method of ${className} with your actual page URL`];

  if (language === 'python') {
    const moduleName = pythonModuleName(className);
    return [
      `import pytest`,
      `from playwright.sync_api import Page, expect`,
      `from pages.${moduleName} import ${className}`,
      ``,
      ...note.map((text) => `# ${text}`),
      ``,
      ...pythonContextFixture(settings),
      `@pytest.fixture`,
      `def page_obj(page: Page${settings.testIdAttribute ? ', playwright' : ''}) -> ${className}:`,
      ...(settings.testIdAttribute
        ? [`    playwright.selectors.set_test_id_attribute(${quote(settings.testIdAttribute, language)})`]
        : []),
      `    page_obj = ${className}(page)`,
      `    page_obj.goto()`,
      ...(settings.click ?? []).map((selector) => `    page.locator(${quote(selector, language)}).first.click()`),
      `    return page_obj`,
      ...tests.flatMap(({ title, lines }) => [
        ``,
        ``,
        `def test_${title.replace(/^should /, '').replace(/ /g, '_')}(page_obj: ${className}):`,
        ...lines.map((line) => `    ${line}`),
        ...(lines.every((line) => line.startsWith('#')) ? ['    pass'] : []),
      ]),
    ].join('\n');
  }

  const isTypeScript = language === 'typescript';
  return [
    isTypeScript
      ? `import { ${settings.device ? 'devices, ' : ''}test, expect } from '@playwright/test';`
      : `const { ${settings.device ? 'devices, ' : ''}test, expect } = require('@playwright/test');`,
    isTypeScript
      ? `import { ${className} } from '../pages/${className}';`
      : `const ${className} = require('../pages/${className}');`,
    ``,
    `// Test file example for ${className}`,
    ...note.map((text) => `// ${text}`),
    ``,
    ...scriptContextOptions(settings),
    `test.describe('${className}', () => {`,
    `  let page${className}${isTypeScript ? `: ${className}` : ''};`,
    ``,
    `  test.beforeEach(async ({ page }) => {`,
    `    page${className} = new ${className}(page);`,
    `    await page${className}.goto();`,
    ...(settings.click ?? []).map((selector) => `    await page.locator(${quote(selector, language)}).first().click();`),
    `  });`,
    ...tests.flatMap(({ title, lines }) => [
      ``,
      `  test('${title}', async () => {`,
      ...lines.map((line) => `    ${line}`),
      `  });`,
    ]),
    `});`,
  ].join('\n');
}

// The tests open the page in the same way as the generator did
function scriptContextOptions({ device, viewport, ignoreHTTPSErrors, storageState, testIdAttribute }: PageSettings): string[] {
  const [width, height] = viewport?.split('x') ?? [];
  const options = [
    // The device would bring its own browser, which may not be installed
    ...(device ? [`...devices[${quote(device, 'typescript')}],`, `browserName: 'chromium',`] : []),
    ...(viewport ? [`viewport: { width: ${width}, height: ${height} },`] : []),
    ...(ignoreHTTPSErrors ? [`ignoreHTTPSErrors: true,`] : []),
    ...(storageState ? [`storageState: ${quote(storageState, 'typescript')},`] : []),
    ...(testIdAttribute ? [`testIdAttribute: ${quote(testIdAttribute, 'typescript')},`] : []),
  ];
  return options.length > 0 ? [`test.use({`, ...options.map((line) => `  ${line}`), `});`, ``] : [];
}

function pythonContextFixture({ device, viewport, ignoreHTTPSErrors, storageState }: PageSettings): string[] {
  const [width, height] = viewport?.split('x') ?? [];
  const options = [
    ...(device ? [`**{k: v for k, v in playwright.devices[${quote(device, 'python')}].items() if k != "default_browser_type"},`] : []),
    ...(viewport ? [`"viewport": {"width": ${width}, "height": ${height}},`] : []),
    ...(ignoreHTTPSErrors ? [`"ignore_https_errors": True,`] : []),
    ...(storageState ? [`"storage_state": ${quote(storageState, 'python')},`] : []),
  ];
  if (options.length === 0) return [];
  return [
    `@pytest.fixture(scope="module")`,
    `def browser_context_args(browser_context_args${device ? ', playwright' : ''}):`,
    `    return {`,
    `        **browser_context_args,`,
    ...options.map((line) => `        ${line}`),
    `    }`,
    ``,
    ``,
  ];
}

function scriptWriter(page: string): Writer {
  const literal = (value: Value) => (typeof value === 'string' ? quote(value, 'typescript') : String(value));
  return {
    action: (method, name, value) =>
      `await ${page}.${method}(${page}.${name}${value === undefined ? '' : `, ${literal(value)}`});`,
    expectation: (name, matcher, value, rowText) =>
      `await expect(${page}.${name}(${rowText === undefined ? '' : literal(rowText)})).${matcher}(${value === undefined ? '' : literal(value)});`,
    fillForm: (method, values) => [
      `await ${page}.${method}({`,
      ...values.map(([name, value]) => `  ${name}: ${literal(value)},`),
      `});`,
    ],
    comment: (text) => `// ${text}`,
  };
}

const pythonWriter: Writer = {
  action: (method, name, value) =>
    `page_obj.${snakeCase(method)}(page_obj.${pythonCase(name)}${value === undefined ? '' : `, ${pythonLiteral(value)}`})`,
  expectation: (name, matcher, value, rowText) =>
    `expect(page_obj.${pythonCase(name)}${rowText === undefined ? '' : `(${pythonLiteral(rowText)})`})`
    + `.${matcher.split('.').map(snakeCase).join('_')}(${value === undefined ? '' : pythonLiteral(value)})`,
  fillForm: (method, values) => [
    `page_obj.${snakeCase(method)}(`,
    ...values.map(([name, value]) => `    ${snakeCase(name)}=${pythonLiteral(value)},`),
    `)`,
  ],
  comment: (text) => `# ${text}`,
};

function pythonLiteral(value: Value): string {
  if (typeof value === 'string') return quote(value, 'python');
  return value ? 'True' : 'False';
}

// The tests use only elements that the user can see and reach when the page opens
function buildTests(locators: Locators, forms: Form[], write: Writer): ExampleTest[] {
  const usable = Object.entries(locators).filter(([, { element }]) => isUsable(element));
  const single = usable.filter(([, locator]) => !locator.row);
  const visible = single.slice(0, MAX_VISIBLE_CHECKS).map(([name]) => write.expectation(name, 'toBeVisible'));
  const tests: ExampleTest[] = [{
    title: 'should display page elements',
    lines: visible.length > 0 ? visible : [write.comment('No visible elements were found: check something on the page here')],
  }];

  const formTest = forms.map((form) => buildFormTest(form, write)).find(Boolean);
  if (formTest) {
    tests.push(formTest);
  } else {
    // Fields first, then links, because a click on a button may change data. Forms are never submitted.
    const rank = ({ element }: { element: ElementInfo }) => {
      if (element.role === 'link') return 1;
      return element.role === 'button' ? 2 : 0;
    };
    const [first] = single
      .filter(([, { element }]) => isEnabled(element) && !(isSubmitButton(element) && closestForm(element)))
      .sort(([, a], [, b]) => rank(a) - rank(b));
    if (first) tests.push(...buildInteractionTests(first[1].element, first[0], write));
  }

  const inRow = usable.find(([, locator]) => locator.row);
  if (inRow) {
    const [name, { row }] = inRow;
    tests.push({ title: 'should find an element by the text of its row', lines: [write.expectation(name, 'toBeVisible', undefined, row!.text)] });
  }
  return tests;
}

function isUsable(el: ElementInfo): boolean {
  return !el.hidden && !el.roleHidden && !el.covered;
}

function isEnabled(el: ElementInfo): boolean {
  let node: ElementInfo['node'] | null = el.node;
  while (node && isElement(node)) {
    if (getAttr(node, 'aria-disabled') === 'true') return false;
    if (getAttr(node, 'disabled') !== undefined && (node === el.node || node.tagName === 'fieldset')) return false;
    node = node.parentNode as ElementInfo['node'] | null;
  }
  return getAttr(el.node, 'readonly') === undefined;
}

function buildFormTest({ fillName, fields, submitName }: Form, write: Writer): ExampleTest | undefined {
  const values = new Map<FormField, Value>();
  const groups = new Set<string>();
  // Filters above a table can hide its rows while the test fills them in, and with them the checkboxes that select a row
  const isRowCheckbox = ({ element, kind }: FormField) =>
    kind === 'checkbox' && !closestForm(element) && [...ancestors(element.node)].some(({ tagName }) => tagName === 'tbody');
  const usable = fields.filter(({ element }) => isUsable(element) && isEnabled(element));
  const hasOthers = usable.some((field) => !isRowCheckbox(field));
  usable.filter((field) => !hasOthers || !isRowCheckbox(field)).forEach((field) => {
    const value = getSampleValue(field.element);
    if (value === undefined) return;
    // Only one radio button of a group can be checked
    if (field.kind === 'radio' && field.element.name) {
      if (groups.has(field.element.name)) return;
      groups.add(field.element.name);
    }
    values.set(field, value);
  });
  if (values.size === 0) return undefined;

  return {
    title: 'should fill the form',
    lines: [
      ...write.fillForm(fillName, [...values].map(([{ name }, value]) => [name, value])),
      ...[...values].flatMap(([{ name, element }, value]) => expectValue(`${name}Locator`, element, value, write)),
      ...(submitName ? [write.comment(`Next: call ${write === pythonWriter ? snakeCase(submitName) : submitName}() and check the result`)] : []),
    ],
  };
}

// Tests that suit the type of the element
function buildInteractionTests(el: ElementInfo, name: string, write: Writer): ExampleTest[] {
  if (el.role === 'button' || el.role === 'link') {
    const tests = [{ title: 'should click the element', lines: [write.action('click', name)] }];
    const text = getText(el.node);
    if (text && text === el.text) {
      tests.push({ title: 'should verify text content', lines: [write.expectation(name, 'toContainText', text.slice(0, 50).trim())] });
    }
    return tests;
  }

  const value = getSampleValue(el);
  if (value === undefined || el.type === 'range') {
    return [{ title: 'should be enabled', lines: [write.expectation(name, 'toBeEnabled')] }];
  }
  if (value === true) {
    return [{ title: 'should check the option', lines: [write.action('check', name), ...expectValue(name, el, value, write)] }];
  }
  return [{
    title: el.tag === 'select' ? 'should select an option' : 'should fill the field',
    lines: [write.action(el.tag === 'select' ? 'select' : 'fill', name, value), ...expectValue(name, el, value, write)],
  }];
}

function expectValue(name: string, el: ElementInfo, value: Value, write: Writer): string[] {
  if (value === true) return [write.expectation(name, 'toBeChecked')];
  // Multiple selects have a list of values
  if (getAttr(el.node, 'multiple') !== undefined) return [];
  // Pages often reformat phone numbers while the user types
  if (el.type === 'tel') return [write.expectation(name, 'not.toHaveValue', '')];
  return [write.expectation(name, 'toHaveValue', String(value))];
}

// A value for the field, or undefined if there is none that fits for sure
function getSampleValue(el: ElementInfo): Value | undefined {
  if (el.type === 'checkbox' || el.type === 'radio') return el.tag === 'input' ? true : undefined;
  if (el.tag === 'select') {
    const options = [...walk(el.node)].filter(isElement)
      .filter((node) => node.tagName === 'option' && getAttr(node, 'disabled') === undefined)
      .map((node) => getAttr(node, 'value') ?? getText(node));
    return options.find(Boolean);
  }
  if (el.tag !== 'textarea' && (el.tag !== 'input' || el.type === 'file')) return undefined;
  // Text is not a valid value for a list of suggestions or a date picker, and its popup covers the next field
  if (el.role === 'combobox' || getAttr(el.node, 'aria-haspopup') !== undefined) return undefined;

  const type = (el.tag === 'input' && el.type) || '';
  const value = (type in SAMPLE_VALUES && getAttr(el.node, 'min')) || SAMPLE_VALUES[type] || 'test value';
  const maxLength = Number(getAttr(el.node, 'maxlength') || value.length);
  return value.slice(0, maxLength).trim() || undefined;
}
