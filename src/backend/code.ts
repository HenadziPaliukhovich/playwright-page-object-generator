import type { Language, Locator } from '../shared/types.js';
import { buildFormMethods, type Form } from './forms.js';
import type { Locators } from './generator.js';

// Address in the generated code if the user did not give one
export const EXAMPLE_URL = 'https://example.com';

/** Comments around the part of a class that updates replace. The rest of the file belongs to the user. */
export const REGION_START = 'region Generated';
export const REGION_END = 'endregion';
const REGION_HINT = `${REGION_START}: updates replace this part. Put your own code below "${REGION_END}".`;

// Members of the generated classes that an element must not shadow
const RESERVED_MEMBERS = new Set([
  'constructor', 'page', 'click', 'fill', 'select', 'getText', 'isVisible', 'isChecked', 'check', 'uncheck',
  'goto',
]);

const PYTHON_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

// "property" would break the @property decorators that follow it in the class body
const PYTHON_RESERVED_MEMBERS = new Set([
  ...PYTHON_KEYWORDS, 'property', 'self', 'page', 'click', 'fill', 'select', 'get_text', 'is_visible',
  'is_checked', 'check', 'uncheck', 'goto',
]);

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g', ў: 'u',
};

// Letters without a decomposed form
const SPECIAL_LATIN: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd' };

// Class members that an element adds: a getter and a locator function, or a single Python property
export function memberNames(base: string, language: Language): string[] {
  return language === 'python' ? [snakeCase(base)] : [base, `${base}Locator`];
}

export function isReserved(base: string, language: Language): boolean {
  const reserved = language === 'python' ? PYTHON_RESERVED_MEMBERS : RESERVED_MEMBERS;
  return reserved.has(memberNames(base, language)[0]);
}

export function renderLocator(locator: Locator, language: Language): string {
  const steps = locator.within ? [renderCall('locator', locator.within, {}, language)] : [];
  steps.push(...(locator.frames ?? []).map((frame) => renderCall('frameLocator', frame, {}, language)));
  if (locator.scope) {
    steps.push(renderCall('locator', locator.scope, {}, language));
  }
  if (locator.row) {
    // The text of the row is a parameter of the generated member
    const { role, selector } = locator.row;
    const rows = role ? renderCall('getByRole', role, {}, language) : renderCall('locator', selector!, {}, language);
    steps.push(rows, language === 'python' ? 'filter(has_text=row_text)' : 'filter({ hasText: rowText })');
  }
  steps.push(renderCall(locator.method, locator.value, locator, language));
  if (locator.nth !== undefined) {
    steps.push(`nth(${locator.nth})`);
  }
  return steps.join('.');
}

function renderCall(method: string, text: string, { role, exact }: Pick<Locator, 'role' | 'exact'>, language: Language): string {
  const value = quote(text, language);
  if (language === 'python') {
    const args = role ? `"${role}", name=${value}` : value;
    return `${snakeCase(method)}(${args}${exact ? ', exact=True' : ''})`;
  }

  const options = [role && `name: ${value}`, exact && 'exact: true'].filter(Boolean).join(', ');
  const args = [role ? `'${role}'` : value, options && `{ ${options} }`].filter(Boolean).join(', ');
  return `${method}(${args})`;
}

/** What a class contains besides its locators. */
export interface ClassContent {
  forms: Form[];
  pageUrl?: string;
  // Names of the classes for parts of the page
  components: string[];
  // The class itself is for a part of the page and has no address
  isComponent: boolean;
}

function generateMethods(
  locators: Locators, { forms, pageUrl = EXAMPLE_URL, components, isComponent }: ClassContent, language: Language
): string[] {
  const formMethods = buildFormMethods(forms, language);
  if (language === 'python') {
    return [
      ...components.flatMap((name) => [
        `    @property`,
        `    def ${snakeCase(componentMember(name, language))}(self):`,
        `        return ${name}(self.page)`,
        ``,
      ]),
      ...(isComponent ? [] : [
        `    def goto(self, url=${quote(pageUrl, language)}):`,
        `        self.page.goto(url)`,
        ``,
      ]),
      ...formMethods,
      ...generatePythonMethods(),
    ];
  }

  const methods: string[] = [];
  const locatorCount = Object.keys(locators).length;
  // Add warning for very large page objects
  if (locatorCount > 100) {
    methods.push(
      `  // Note: This Page Object has ${locatorCount} locators. Consider splitting into multiple classes.`,
      ``
    );
  }
  components.forEach((name) => {
    methods.push(`  get ${componentMember(name, language)}() {`, `    return new ${name}(this.page);`, `  }`, ``);
  });
  if (!isComponent) {
    methods.push(
      `  async goto(url = ${quote(pageUrl, language)}) {`,
      `    await this.page.goto(url);`,
      `  }`,
      ``
    );
  }

  // Only generate individual getters for small-medium page objects
  if (locatorCount <= 100) {
    Object.entries(locators).filter(([, locator]) => !locator.row).forEach(([name]) => {
      const getterName = name.replace(/Locator$/, '');
      methods.push(`  get ${getterName}() {`, `    return this.${name}();`, `  }`, ``);
    });
  }

  methods.push(...formMethods, ...generateScriptMethods(language));
  return methods;
}

/** Name of the member that holds a component, e.g. "header" for HeaderComponent. */
export function componentMember(className: string, language: Language): string {
  const [short, full] = [className.replace(/(?<=.)Component$/, ''), className].map((name) => name[0].toLowerCase() + name.slice(1));
  return isReserved(short, language) ? full : short;
}

// Common action methods of TypeScript and JavaScript classes, which differ only in the type annotations
function generateScriptMethods(language: Language): string[] {
  const target = language === 'typescript' ? 'locatorFn: () => Locator' : 'locatorFn';
  const value = language === 'typescript' ? 'value: string' : 'value';
  const method = (name: string, args: string, body: string) => [`  async ${name}(${args}) {`, `    ${body}`, `  }`, ``];
  return [
    ...method('click', target, 'await locatorFn().click();'),
    ...method('fill', `${target}, ${value}`, 'await locatorFn().fill(value);'),
    ...method('select', `${target}, ${value}`, 'await locatorFn().selectOption(value);'),
    ...method('getText', target, 'return await locatorFn().textContent();'),
    ...method('isVisible', target, 'return await locatorFn().isVisible();'),
    ...method('isChecked', target, 'return await locatorFn().isChecked();'),
    ...method('check', target, 'await locatorFn().check();'),
    ...method('uncheck', target, 'await locatorFn().uncheck();'),
  ].slice(0, -1);
}

function generatePythonMethods(): string[] {
  // Elements are properties returning a Locator, so helpers take the Locator itself
  const method = (name: string, args: string, body: string) => [`    def ${name}(self, ${args}):`, `        ${body}`, ``];
  return [
    ...method('click', 'locator', 'locator.click()'),
    ...method('fill', 'locator, value', 'locator.fill(value)'),
    ...method('select', 'locator, value', 'locator.select_option(value)'),
    ...method('get_text', 'locator', 'return locator.text_content()'),
    ...method('is_visible', 'locator', 'return locator.is_visible()'),
    ...method('is_checked', 'locator', 'return locator.is_checked()'),
    ...method('check', 'locator', 'locator.check()'),
    ...method('uncheck', 'locator', 'locator.uncheck()'),
  ].slice(0, -1);
}

/** Builds the class. Its generated part is marked, so that it can be replaced later without the code of the user. */
export function buildClass(className: string, locators: Locators, content: ClassContent, language: Language): string {
  const methods = generateMethods(locators, content, language);
  const entries = Object.entries(locators);
  if (language === 'python') {
    const definitions = entries.map(([name, locator]) => {
      const definition = locator.row
        ? `    def ${pythonCase(name)}(self, row_text):`
        : `    @property\n    def ${pythonCase(name)}(self):`;
      return `${definition}\n        return self.page.${renderLocator(locator, 'python')}\n`;
    });
    return [
      ...importLines(content, language),
      ``,
      `class ${className}:`,
      `    def __init__(self, page: Page):`,
      `        self.page = page`,
      ``,
      `    # ${REGION_HINT}`,
      ...definitions,
      ...methods,
      `    # ${REGION_END}`,
    ].join('\n');
  }

  const isTypeScript = language === 'typescript';
  const rowParameter = isTypeScript ? 'rowText: string | RegExp' : 'rowText';
  return [
    ...importLines(content, language),
    ...(isTypeScript || content.components.length > 0 ? [``] : []),
    `${isTypeScript ? 'export ' : ''}class ${className} {`,
    ...(isTypeScript
      ? [`  constructor(protected readonly page: Page) {}`]
      : [`  constructor(page) {`, `    this.page = page;`, `  }`]),
    ``,
    `  // #${REGION_HINT}`,
    ...entries.map(([name, locator]) =>
      `  ${name} = (${locator.row ? rowParameter : ''}) => this.page.${renderLocator(locator, language)};`
    ),
    ``,
    ...methods,
    `  // #${REGION_END}`,
    `}`,
    ...(isTypeScript ? [] : [``, `module.exports = ${className};`]),
  ].join('\n');
}

function importLines({ components }: ClassContent, language: Language): string[] {
  switch (language) {
    case 'python':
      return [
        `from playwright.sync_api import Page`,
        ...components.map((name) => `from pages.${pythonModuleName(name)} import ${name}`),
      ];
    case 'javascript':
      return components.map((name) => `const ${name} = require('./${name}');`);
    default:
      return [
        `import type { Locator, Page } from '@playwright/test';`,
        ...components.map((name) => `import { ${name} } from './${name}';`),
      ];
  }
}

export function pythonCase(str: string): string {
  return snakeCase(str.replace(/Locator$/, ''));
}

export function snakeCase(str: string): string {
  return str
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_(?=[a-z])/, '');
}

// File name of the class, avoiding modules that cannot be imported (e.g. "import.py")
export function pythonModuleName(className: string): string {
  const name = snakeCase(className);
  return PYTHON_KEYWORDS.has(name) ? `${name}_page` : name;
}

export function buildFileName(className: string, language: Language): string {
  if (language === 'python') return `${pythonModuleName(className)}.py`;
  return `${className}.${language === 'javascript' ? 'js' : 'ts'}`;
}

export function camelCase(str: string | undefined): string {
  if (!str) return '';
  return str
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[\u0400-\u04ff]/g, (c) => CYRILLIC_TO_LATIN[c] ?? ' ')
    .replace(/[ßæœøłđ]/g, (c) => SPECIAL_LATIN[c])
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word, i) => (i === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('')
    .replace(/^[0-9]/, (c) => '_' + c);
}

export function cssString(str: string): string {
  return `"${str.replace(/["\\]/g, '\\$&').replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
}

// Text as a string literal of the language
export function quote(str: string, language: Language): string {
  const literal = language === 'python' ? JSON.stringify(str) : `'${escapeString(str)}'`;
  // Regular expressions and editors take these for the end of the line
  return literal.replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}

function escapeString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}
