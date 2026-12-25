import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { GeneratorResult, Language, Locator } from '../shared/types.js';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

interface ElementInfo {
  node: Element;
  tag: string;
  type?: string;
  name?: string;
  id?: string;
  value?: string;
  text: string;
  placeholder?: string;
  label?: Label;
  role?: string;
  dataTestId?: string;
}

interface Label {
  text: string;
  // Includes the content of nested controls, which Playwright treats as part of the label
  fullText: string;
}

// The locators of the class by name, each with the element that it was made for
type Locators = Record<string, Locator & { element: ElementInfo }>;

// Elements by locator kind and the value that this kind of locator is compared with
type LocatorIndex = Map<string, { values: Map<string, ElementInfo[]>; searchText?: string }>;

const LABELABLE_TAGS = new Set(['button', 'input', 'meter', 'output', 'progress', 'select', 'textarea']);

const BUTTON_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image']);

// Explicit roles whose accessible name comes from their text
const NAMED_ROLES = new Set([
  'button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio',
]);

// Members of the generated classes that an element must not shadow
const RESERVED_MEMBERS = new Set([
  'constructor', 'page', 'click', 'fill', 'select', 'getText', 'isVisible', 'isChecked', 'check', 'uncheck',
]);

const PYTHON_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

// "property" would break the @property decorators that follow it in the class body
const PYTHON_RESERVED_MEMBERS = new Set([
  ...PYTHON_KEYWORDS, 'property', 'page', 'click', 'fill', 'select', 'get_text', 'is_visible',
]);

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g', ў: 'u',
};

export function generatePageObject(html: string, className: string, language: Language = 'typescript'): GeneratorResult {
  const warnings: string[] = [];

  try {
    if (!html || typeof html !== 'string') {
      throw new Error('HTML must be a non-empty string');
    }

    const trimmedHtml = html.trim();
    if (trimmedHtml.length === 0) {
      throw new Error('HTML cannot be empty');
    }

    // Warn if HTML is very large (>1MB)
    if (trimmedHtml.length > 1048576) {
      warnings.push('⚠️  HTML is very large (>1MB). Generation may take 30+ seconds.');
    } else if (trimmedHtml.length > 500000) {
      warnings.push('⚠️  HTML is large (>500KB). Generation may take 10+ seconds.');
    }

    const { elements, index } = extractInteractiveElements(trimmedHtml);

    if (elements.length === 0) {
      warnings.push('No interactive elements found in HTML. Add buttons, inputs, or links.');
    }

    const locators = generateLocators(elements, index, warnings, language);
    const methods = generateMethods(locators, language);
    const code = buildClass(className, locators, methods, language);
    const exampleTest = buildExampleTest(className, locators, language);
    const projectStructure = buildProjectStructure(className, language);

    return {
      code,
      fileName: buildFileName(className, language),
      exampleTest,
      projectStructure,
      elementCount: elements.length,
      locatorsGenerated: Object.keys(locators).length,
      locators: Object.entries(locators).map(([name, { element, ...locator }]) => ({
        name: language === 'python' ? pythonCase(name) : name,
        code: renderLocator(locator, language),
        locator,
      })),
      warnings,
    };
  } catch (error) {
    throw new Error(`Failed to generate Page Object: ${String(error)}`);
  }
}

function extractInteractiveElements(html: string): { elements: ElementInfo[]; index: LocatorIndex } {
  const nodes = [...walk(parse(html))].filter(isElement);
  const labels = findLabels(nodes);
  const elements: ElementInfo[] = [];
  const index: LocatorIndex = new Map();

  nodes.forEach((node) => {
    const info = describeElement(node, labels.get(node));
    if (isInteractive(node)) {
      elements.push(info);
    }

    // Other elements are indexed as well, because locators can match them too
    getCandidates(info, true).forEach(({ kind, indexedValue }) => {
      const entry = index.get(kind) ?? { values: new Map<string, ElementInfo[]>() };
      const matches = entry.values.get(indexedValue) ?? [];
      matches.push(info);
      entry.values.set(indexedValue, matches);
      index.set(kind, entry);
    });
  });

  return { elements, index };
}

// Yields the nodes in document order, without recursion so that deep markup is safe
export function* walk(root: Node, skipContent?: (node: Node) => boolean): Generator<Node> {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    yield node;
    if ('childNodes' in node && !(node !== root && skipContent?.(node))) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push(node.childNodes[i]);
      }
    }
  }
}

export function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((attr) => attr.name === name)?.value;
}

function getText(node: Node, skipContent?: (node: Node) => boolean): string {
  let text = '';
  for (const child of walk(node, skipContent)) {
    if (child.nodeName === '#text') {
      text += (child as DefaultTreeAdapterTypes.TextNode).value;
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}

// Name that an element gets from its content, including icons, or else from a title
function getContentName(el: Element): string {
  let name = '';
  let childTitle = '';
  for (const node of walk(el, (child) => isElement(child) && (isHidden(child) || getIconName(child) !== undefined))) {
    if (node.nodeName === '#text') {
      name += (node as DefaultTreeAdapterTypes.TextNode).value;
    } else if (isElement(node) && node !== el && !isHidden(node)) {
      name += getIconName(node) ?? '';
      childTitle ||= getAttr(node, 'title')?.trim() ?? '';
    }
  }
  return [name, childTitle, getAttr(el, 'title') ?? ''].map((text) => text.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
}

function isHidden(el: Element): boolean {
  return ['style', 'script', 'noscript'].includes(el.tagName)
    || getAttr(el, 'aria-hidden') === 'true'
    || getAttr(el, 'hidden') !== undefined;
}

// Name of an element that replaces its content, or undefined if the content counts
function getIconName(el: Element): string | undefined {
  const label = getAttr(el, 'aria-label')?.trim();
  if (label) return label;
  if (el.tagName === 'img') return getAttr(el, 'alt') ?? '';
  if (el.tagName === 'svg') {
    const title = el.childNodes.find((child) => child.nodeName === 'title');
    return title ? getText(title) : '';
  }
  return undefined;
}

function isInteractive(el: Element): boolean {
  if (el.tagName === 'input') return getAttr(el, 'type')?.toLowerCase() !== 'hidden';
  if (el.tagName === 'a' && getAttr(el, 'href') !== undefined) return true;
  return ['button', 'textarea', 'select'].includes(el.tagName) || ['button', 'link'].includes(getAttr(el, 'role') ?? '');
}

function describeElement(el: Element, label: Label | undefined): ElementInfo {
  const tag = el.tagName;
  const type = getAttr(el, 'type')?.toLowerCase();
  const isButtonInput = tag === 'input' && BUTTON_INPUT_TYPES.has(type ?? '');

  let role = getAttr(el, 'role')?.trim().split(/\s+/)[0] || undefined;
  if (!role) {
    if (tag === 'button' || isButtonInput) role = 'button';
    if (tag === 'a' && getAttr(el, 'href') !== undefined) role = 'link';
  }

  let text = '';
  if (isButtonInput) {
    const defaultText = { submit: 'Submit', reset: 'Reset', image: 'Submit' }[type!] ?? '';
    text = type === 'image'
      ? getAttr(el, 'alt') || getAttr(el, 'title') || defaultText
      : getAttr(el, 'value') ?? defaultText;
  } else if (tag !== 'select' && tag !== 'textarea') {
    if (NAMED_ROLES.has(role ?? '')) text = getContentName(el);
    else if (isInteractive(el)) text = getText(el);
  }

  return {
    node: el,
    tag,
    type,
    name: getAttr(el, 'name'),
    id: getAttr(el, 'id'),
    value: getAttr(el, 'value'),
    text,
    placeholder: getAttr(el, 'placeholder'),
    label,
    role,
    dataTestId: getAttr(el, 'data-testid'),
  };
}

// Same precedence as Playwright: aria-labelledby, aria-label, then <label>
function findLabels(nodes: Element[]): Map<Element, Label> {
  const labels = new Map<Element, Label>();
  const byId = new Map<string, Element>();
  nodes.forEach((el) => {
    const id = getAttr(el, 'id');
    if (id && !byId.has(id)) byId.set(id, el);
  });

  nodes.forEach((el) => {
    const labelledBy = (getAttr(el, 'aria-labelledby') ?? '').split(/\s+/).map((id) => byId.get(id)).find(Boolean);
    const text = (labelledBy && getText(labelledBy)) || getAttr(el, 'aria-label')?.trim();
    if (text) labels.set(el, { text, fullText: text });
  });

  nodes.filter((el) => el.tagName === 'label').forEach((labelEl) => {
    const target = getAttr(labelEl, 'for');
    const control = target === undefined ? findControl(labelEl) : byId.get(target);
    const text = getText(labelEl, (node) => LABELABLE_TAGS.has(node.nodeName));
    if (control && text && LABELABLE_TAGS.has(control.tagName) && !labels.has(control)) {
      labels.set(control, { text, fullText: getText(labelEl) });
    }
  });

  return labels;
}

function findControl(labelEl: Element): Element | undefined {
  for (const node of walk(labelEl)) {
    if (isElement(node) && LABELABLE_TAGS.has(node.tagName) && getAttr(node, 'type')?.toLowerCase() !== 'hidden') {
      return node;
    }
  }
  return undefined;
}

function generateLocators(elements: ElementInfo[], index: LocatorIndex, warnings: string[], language: Language): Locators {
  const locators: Locators = {};
  const usedNames = new Set<string>();
  const counters = new Map<string, number>();
  const ambiguous = new Map<string, number>();
  const unnamed: string[] = [];

  elements.forEach((el, idx) => {
    try {
      const name = generateLocatorName(el, idx, usedNames, counters, language);

      const { locator, matches } = generateLocator(el, index) ?? {};
      if (locator && matches) {
        if (matches.length > 1) {
          const code = renderLocator(locator, language);
          ambiguous.set(code, (ambiguous.get(code) ?? 0) + 1);
          locator.nth = matches.indexOf(el);
        }
        if (isUnnamedControl(el)) {
          unnamed.push(language === 'python' ? pythonCase(name) : name);
        }
        locators[name] = { ...locator, element: el };
      } else {
        warnings.push(`Could not generate locator for element at index ${idx}`);
      }
    } catch (err) {
      warnings.push(`Error generating locator for element ${idx}`);
    }
  });

  ambiguous.forEach((count, code) => {
    warnings.push(`${count} locator(s) use ${code} with a position (nth), because it matches several elements. A data-testid would be more stable.`);
  });

  if (unnamed.length > 0) {
    const names = unnamed.slice(0, 5).join(', ') + (unnamed.length > 5 ? ', ...' : '');
    warnings.push(`${unnamed.length} button(s) or link(s) have no text, label, id or test id, so they use CSS that may break when the page changes: ${names}. Add an aria-label or a data-testid.`);
  }

  return locators;
}

function generateLocatorName(el: ElementInfo, idx: number, usedNames: Set<string>, counters: Map<string, number>, language: Language): string {
  // The first attribute that yields a usable identifier wins
  const sources = [el.dataTestId, el.id, el.name, el.placeholder, el.text.slice(0, 25), el.label?.text];
  let base = sources.map((source) => camelCase(source)).find((name) => name) || `element${idx}`;

  const reserved = language === 'python' ? PYTHON_RESERVED_MEMBERS : RESERVED_MEMBERS;
  if (reserved.has(memberNames(base, language)[0])) {
    base += 'Element';
  }

  // Ensure uniqueness
  const stem = base.replace(/\d+$/, '');
  let finalBase = base;
  while (memberNames(finalBase, language).some((member) => usedNames.has(member))) {
    const counter = (counters.get(stem) ?? 0) + 1;
    counters.set(stem, counter);
    finalBase = stem + counter;
  }

  memberNames(finalBase, language).forEach((member) => usedNames.add(member));
  return finalBase + 'Locator';
}

// Class members that an element adds: a getter and a locator function, or a single Python property
function memberNames(base: string, language: Language): string[] {
  return language === 'python' ? [snakeCase(base)] : [base, `${base}Locator`];
}

// Picks the first candidate that matches only this element, or the preferred one if none does
function generateLocator(el: ElementInfo, index: LocatorIndex): { locator: Locator; matches: ElementInfo[] } | null {
  if (isUnnamedControl(el)) {
    const candidates = getCandidates(el).map(({ kind, indexedValue, locator }) => ({
      locator,
      matches: index.get(kind)!.values.get(indexedValue)!,
    }));
    return candidates.find(({ matches }) => matches.length === 1)
      ?? { locator: { method: 'locator', value: buildCssPath(el.node, index) }, matches: [el] };
  }

  const options = getCandidates(el).map(({ kind, indexedValue, locator }) => {
    const entry = index.get(kind)!;
    const matches = entry.values.get(indexedValue)!;

    // These locators match substrings and ignore case unless they are exact
    if (locator.method !== 'getByTestId' && locator.method !== 'locator') {
      entry.searchText ??= [...entry.values.keys()].join('\n').toLowerCase();
      const needle = locator.value.toLowerCase();
      if (entry.searchText.indexOf(needle) !== entry.searchText.lastIndexOf(needle)) {
        return { locator: { ...locator, value: indexedValue, exact: true }, matches };
      }
    }
    return { locator, matches };
  });

  return options.find(({ matches }) => matches.length === 1) ?? options[0] ?? null;
}

// Buttons and links, usually with just an icon, that offer nothing better than CSS
function isUnnamedControl(el: ElementInfo): boolean {
  return (el.role === 'button' || el.role === 'link')
    && !(el.dataTestId || el.label || el.text || el.placeholder || el.id || el.name);
}

// Position of an element below the closest ancestor with a unique id, or else below the body
function buildCssPath(el: Element, index: LocatorIndex): string {
  const path: string[] = [];
  let node = el;
  while (node.tagName !== 'body') {
    const id = getAttr(node, 'id');
    if (id && index.get('locator:')?.values.get(idSelector(id))?.length === 1) {
      path.unshift(idSelector(id));
      return path.join(' > ');
    }
    const parent = node.parentNode as Element;
    const sameTag = parent.childNodes.filter((child) => child.nodeName === node.nodeName);
    const position = sameTag.length > 1 ? `:nth-of-type(${sameTag.indexOf(node) + 1})` : '';
    path.unshift(node.tagName.replace(/[^\w-]/g, '\\$&') + position);
    node = parent;
  }
  return ['body', ...path].join(' > ');
}

function idSelector(id: string): string {
  return /^[a-zA-Z_][\w-]*$/.test(id) ? `#${id}` : `[id=${cssString(id)}]`;
}

// Possible locators in order of preference; the least reliable ones only if nothing else fits, unless "all" is set
function getCandidates(el: ElementInfo, all = false): { kind: string; indexedValue: string; locator: Locator }[] {
  const candidates: { kind: string; indexedValue: string; locator: Locator }[] = [];
  const add = (locator: Locator, indexedValue = locator.value) =>
    candidates.push({ kind: `${locator.method}:${locator.role ?? ''}`, indexedValue, locator });

  // 1. Try data-testid first
  if (el.dataTestId) {
    add({ method: 'getByTestId', value: el.dataTestId });
  }

  // 2. Try labels
  if (el.label) {
    add({ method: 'getByLabel', value: el.label.text }, el.label.fullText);
  }

  // 3. Try semantic roles
  const accessibleName = el.label?.text ?? el.text;
  if (el.role && NAMED_ROLES.has(el.role) && accessibleName) {
    add({ method: 'getByRole', role: el.role, value: accessibleName });
  }

  // 4. Try placeholder
  if (el.placeholder) {
    add({ method: 'getByPlaceholder', value: el.placeholder });
  }

  // 5. Try text content
  if ((all || candidates.length === 0) && el.text) {
    add({ method: 'getByText', value: el.text });
  }

  // 6. Fallback: use ID or name
  if (el.id) {
    add({ method: 'locator', value: idSelector(el.id) });
  }

  if (el.name) {
    const isChoice = (el.type === 'radio' || el.type === 'checkbox') && el.value !== undefined;
    add({ method: 'locator', value: `[name=${cssString(el.name)}]` });
    if (isChoice) {
      add({ method: 'locator', value: `[name=${cssString(el.name)}][value=${cssString(el.value!)}]` });
    }
  }

  // 7. Last resort: CSS selector by link target or tag
  const href = el.tag === 'a' && getAttr(el.node, 'href');
  if ((all || candidates.length === 0) && href) {
    add({ method: 'locator', value: `a[href=${cssString(href)}]` });
  }

  if ((all || candidates.length === 0) && (el.type || el.tag === 'input')) {
    add({ method: 'locator', value: el.type ? `${el.tag}[type=${cssString(el.type)}]` : 'input:not([type])' });
  }

  return candidates;
}

function renderLocator(locator: Locator, language: Language): string {
  const nth = locator.nth === undefined ? '' : `.nth(${locator.nth})`;

  if (language === 'python') {
    const value = JSON.stringify(locator.value);
    const args = locator.role ? `"${locator.role}", name=${value}` : value;
    const exact = locator.exact ? ', exact=True' : '';
    return `${snakeCase(locator.method)}(${args}${exact})${nth}`;
  }

  const value = `'${escapeString(locator.value)}'`;
  const options = [locator.role && `name: ${value}`, locator.exact && 'exact: true'].filter(Boolean).join(', ');
  const args = [locator.role ? `'${locator.role}'` : value, options && `{ ${options} }`].filter(Boolean).join(', ');
  return `${locator.method}(${args})${nth}`;
}

function generateMethods(locators: Locators, language: Language = 'typescript'): string[] {
  if (language === 'python') return generatePythonMethods();
  if (language === 'javascript') return generateJavaScriptMethods(locators);
  return generateTypeScriptMethods(locators);
}

function generateTypeScriptMethods(locators: Locators): string[] {
  const methods: string[] = [];
  const locatorCount = Object.keys(locators).length;

  // Only generate individual getters for small-medium page objects
  if (locatorCount <= 100) {
    Object.entries(locators).forEach(([name]) => {
      const getterName = name.replace(/Locator$/, '');
      methods.push(
        `  get ${getterName}() {`,
        `    return this.${name}();`,
        `  }`,
        ``
      );
    });
  }

  // Common action methods (always included)
  methods.push(
    `  async click(locatorFn: () => any) {`,
    `    await locatorFn().click();`,
    `  }`,
    ``,
    `  async fill(locatorFn: () => any, value: string) {`,
    `    await locatorFn().fill(value);`,
    `  }`,
    ``,
    `  async select(locatorFn: () => any, value: string) {`,
    `    await locatorFn().selectOption(value);`,
    `  }`,
    ``,
    `  async getText(locatorFn: () => any) {`,
    `    return await locatorFn().textContent();`,
    `  }`,
    ``,
    `  async isVisible(locatorFn: () => any) {`,
    `    return await locatorFn().isVisible();`,
    `  }`,
    ``,
    `  async isChecked(locatorFn: () => any) {`,
    `    return await locatorFn().isChecked();`,
    `  }`,
    ``,
    `  async check(locatorFn: () => any) {`,
    `    await locatorFn().check();`,
    `  }`,
    ``,
    `  async uncheck(locatorFn: () => any) {`,
    `    await locatorFn().uncheck();`,
    `  }`
  );

  // Add warning for very large page objects
  if (locatorCount > 100) {
    methods.unshift(
      `  // Note: This Page Object has ${locatorCount} locators. Consider splitting into multiple classes.`,
      ``
    );
  }

  return methods;
}

function generateJavaScriptMethods(locators: Locators): string[] {
  // Same as TypeScript but without type annotations
  const methods: string[] = [];
  const locatorCount = Object.keys(locators).length;

  if (locatorCount <= 100) {
    Object.entries(locators).forEach(([name]) => {
      const getterName = name.replace(/Locator$/, '');
      methods.push(`  get ${getterName}() {`, `    return this.${name}();`, `  }`, ``);
    });
  }

  methods.push(
    `  async click(locatorFn) {`,
    `    await locatorFn().click();`,
    `  }`,
    ``,
    `  async fill(locatorFn, value) {`,
    `    await locatorFn().fill(value);`,
    `  }`,
    ``,
    `  async select(locatorFn, value) {`,
    `    await locatorFn().selectOption(value);`,
    `  }`,
    ``,
    `  async getText(locatorFn) {`,
    `    return await locatorFn().textContent();`,
    `  }`,
    ``,
    `  async isVisible(locatorFn) {`,
    `    return await locatorFn().isVisible();`,
    `  }`
  );

  return methods;
}

function generatePythonMethods(): string[] {
  // Elements are properties returning a Locator, so helpers take the Locator itself
  return [
    `    async def click(self, locator):`,
    `        await locator.click()`,
    ``,
    `    async def fill(self, locator, value):`,
    `        await locator.fill(value)`,
    ``,
    `    async def select(self, locator, value):`,
    `        await locator.select_option(value)`,
    ``,
    `    async def get_text(self, locator):`,
    `        return await locator.text_content()`,
    ``,
    `    async def is_visible(self, locator):`,
    `        return await locator.is_visible()`
  ];
}

function buildClass(className: string, locators: Locators, methods: string[], language: Language = 'typescript'): string {
  if (language === 'python') return buildPythonClass(className, locators, methods);
  if (language === 'javascript') return buildJavaScriptClass(className, locators, methods);
  return buildTypeScriptClass(className, locators, methods);
}

function buildTypeScriptClass(className: string, locators: Locators, methods: string[]): string {
  let code = `import { Page } from '@playwright/test';\n\nexport class ${className} {\n  constructor(private page: Page) {}\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `  ${name} = () => this.page.${renderLocator(locator, 'typescript')};`
  );
  code += locatorLines.join('\n');
  code += '\n\n';
  code += methods.join('\n');
  code += '\n}';

  return code;
}

function buildJavaScriptClass(className: string, locators: Locators, methods: string[]): string {
  let code = `const { Page } = require('@playwright/test');\n\nclass ${className} {\n  constructor(page) {\n    this.page = page;\n  }\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `  ${name} = () => this.page.${renderLocator(locator, 'javascript')};`
  );
  code += locatorLines.join('\n');
  code += '\n\n';
  code += methods.join('\n');
  code += `\n}\n\nmodule.exports = ${className};`;

  return code;
}

function buildPythonClass(className: string, locators: Locators, methods: string[]): string {
  let code = `from playwright.async_api import Page\n\nclass ${className}:\n    def __init__(self, page: Page):\n        self.page = page\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `    @property\n    def ${pythonCase(name)}(self):\n        return self.page.${renderLocator(locator, 'python')}`
  );
  code += locatorLines.join('\n\n');
  code += '\n\n';
  code += methods.join('\n');

  return code;
}

function pythonCase(str: string): string {
  return snakeCase(str.replace(/Locator$/, ''));
}

function snakeCase(str: string): string {
  return str
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_(?=[a-z])/, '');
}

// File name of the class, avoiding modules that cannot be imported (e.g. "import.py")
function pythonModuleName(className: string): string {
  const name = snakeCase(className);
  return PYTHON_KEYWORDS.has(name) ? `${name}_page` : name;
}

function buildFileName(className: string, language: Language): string {
  if (language === 'python') return `${pythonModuleName(className)}.py`;
  return `${className}.${language === 'javascript' ? 'js' : 'ts'}`;
}

function buildExampleTest(className: string, locators: Locators, language: Language = 'typescript'): string {
  if (language === 'python') return buildPythonTest(className, locators);
  if (language === 'javascript') return buildJavaScriptTest(className, locators);
  return buildTypeScriptTest(className, locators);
}

function buildTypeScriptTest(className: string, locators: Locators): string {
  const lines: string[] = [];
  const locatorNames = Object.keys(locators);
  const firstLocatorName = locatorNames[0];
  const secondLocatorName = locatorNames[1];

  lines.push(`import { test, expect } from '@playwright/test';`);
  lines.push(`import { ${className} } from '../pages/${className}';`, ``);

  lines.push(`// Test file example for ${className}`);
  lines.push(`// Replace 'https://example.com' with your actual page URL`, ``);

  lines.push(`test.describe('${className}', () => {`);
  lines.push(`  let page${className}: ${className};`, ``);

  lines.push(`  test.beforeEach(async ({ page }) => {`);
  lines.push(`    // Navigate to your page`);
  lines.push(`    await page.goto('https://example.com');`);
  lines.push(`    page${className} = new ${className}(page);`);
  lines.push(`  });`, ``);

  lines.push(`  test('should display page elements', async () => {`);
  lines.push(`    // Verify key elements are visible`);
  if (firstLocatorName) {
    lines.push(`    await expect(page${className}.${firstLocatorName}()).toBeVisible();`);
  }
  if (secondLocatorName) {
    lines.push(`    await expect(page${className}.${secondLocatorName}()).toBeVisible();`);
  }
  lines.push(`  });`, ``);

  if (firstLocatorName) {
    const examples = buildInteractionExamples(locators[firstLocatorName].element, `page${className}`, firstLocatorName);
    examples.forEach(([title, ...body]) => {
      lines.push(`  test('${title}', async () => {`, ...body.map((line) => `    ${line}`), `  });`, ``);
    });
  }
  lines.pop();
  lines.push(`});`);

  return lines.join('\n');
}

// Values that the browser accepts for inputs with a fixed format
const SAMPLE_VALUES: Record<string, string> = {
  color: '#336699',
  date: '2025-01-31',
  'datetime-local': '2025-01-31T12:30',
  email: 'user@example.com',
  month: '2025-01',
  number: '1',
  tel: '+1 555 0100',
  time: '12:30',
  url: 'https://example.com',
  week: '2025-W05',
};

// Example tests that suit the type of the element: a title followed by the lines of the test
function buildInteractionExamples(el: ElementInfo, page: string, name: string): string[][] {
  const target = `${page}.${name}`;

  if (el.role === 'button' || el.role === 'link') {
    const examples = [['should click the element', `await ${page}.click(${target});`]];
    const text = getText(el.node);
    if (text && text === el.text) {
      examples.push([
        'should verify text content',
        `await expect(${target}()).toContainText('${escapeString(text.slice(0, 50).trim())}');`,
      ]);
    }
    return examples;
  }
  if (el.type === 'checkbox' || el.type === 'radio') {
    return [['should check the option', `await ${page}.check(${target});`, `await expect(${target}()).toBeChecked();`]];
  }
  if (el.tag === 'select') {
    return [[
      'should select an option',
      `await expect(${target}()).toBeEnabled();`,
      `// Replace 'value' with one of the options`,
      `// await ${page}.select(${target}, 'value');`,
    ]];
  }
  if (el.tag === 'textarea' || (el.tag === 'input' && el.type !== 'file' && el.type !== 'range')) {
    const value = SAMPLE_VALUES[(el.tag === 'input' && el.type) || ''] ?? 'test value';
    return [['should fill the field', `await ${page}.fill(${target}, '${value}');`, `await expect(${target}()).toHaveValue('${value}');`]];
  }
  return [['should be enabled', `await expect(${target}()).toBeEnabled();`]];
}

function buildJavaScriptTest(className: string, locators: Locators): string {
  const firstLocatorName = Object.keys(locators)[0];
  const lines = [
    `const { test, expect } = require('@playwright/test');`,
    `const ${className} = require('../pages/${className}');`,
    ``,
    `test.describe('${className}', () => {`,
    `  let page${className};`,
    ``,
    `  test.beforeEach(async ({ page }) => {`,
    `    await page.goto('https://example.com');`,
    `    page${className} = new ${className}(page);`,
    `  });`,
    ``,
    `  test('should display elements', async () => {`,
    ...(firstLocatorName ? [`    await expect(page${className}.${firstLocatorName}()).toBeVisible();`] : []),
    `  });`,
    `});`,
  ];
  return lines.join('\n');
}

function buildPythonTest(className: string, locators: Locators): string {
  const firstLocatorName = Object.keys(locators)[0];
  const lines = [
    `import pytest`,
    `from playwright.async_api import async_playwright`,
    `from pages.${pythonModuleName(className)} import ${className}`,
    ``,
    `@pytest.mark.asyncio`,
    `async def test_page_elements():`,
    `    async with async_playwright() as p:`,
    `        browser = await p.chromium.launch()`,
    `        page = await browser.new_page()`,
    `        await page.goto('https://example.com')`,
    `        page_obj = ${className}(page)`,
    ``,
    ...(firstLocatorName
      ? [
          `        # Test element visibility`,
          `        assert await page_obj.is_visible(page_obj.${pythonCase(firstLocatorName)})`,
          ``,
        ]
      : []),
    `        await browser.close()`,
  ];
  return lines.join('\n');
}

function camelCase(str: string | undefined): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/[\u0400-\u04ff]/g, (c) => CYRILLIC_TO_LATIN[c] ?? ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word, i) => (i === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('')
    .replace(/^[0-9]/, (c) => '_' + c);
}

function cssString(str: string): string {
  return `"${str.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
}

function escapeString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

function buildProjectStructure(className: string, language: Language = 'typescript'): string {
  if (language === 'python') {
    return buildPythonProjectStructure(className);
  }
  if (language === 'javascript') {
    return buildJavaScriptProjectStructure(className);
  }
  return buildTypeScriptProjectStructure(className);
}

function buildTypeScriptProjectStructure(className: string): string {
  const lines: string[] = [];

  lines.push('# 📁 Recommended Project Structure\n');
  lines.push('```');
  lines.push('my-test-project/');
  lines.push('├── pages/');
  lines.push(`│   ├── ${className}.ts          ← Save your generated class here`);
  lines.push('│   ├── LoginPage.ts             (other page objects)');
  lines.push('│   └── HeaderComponent.ts');
  lines.push('├── tests/');
  lines.push(`│   ├── ${className}.spec.ts    ← Save test file here`);
  lines.push('│   ├── login.spec.ts');
  lines.push('│   └── navigation.spec.ts');
  lines.push('├── playwright.config.ts');
  lines.push('├── package.json');
  lines.push('└── tsconfig.json');
  lines.push('```\n');

  lines.push('## 📋 Quick Setup\n');

  lines.push('### 1. Create Project Folders\n');
  lines.push('```bash');
  lines.push('mkdir -p my-test-project/{pages,tests}');
  lines.push('cd my-test-project');
  lines.push('```\n');

  lines.push('### 2. Initialize Playwright Project\n');
  lines.push('```bash');
  lines.push('npm init -y');
  lines.push('npm install --save-dev @playwright/test typescript ts-node @types/node');
  lines.push('npx playwright install');
  lines.push('```\n');

  lines.push('### 3. Create Configuration Files\n');

  lines.push('**tsconfig.json:**');
  lines.push('```json');
  lines.push('{');
  lines.push('  "compilerOptions": {');
  lines.push('    "target": "ES2020",');
  lines.push('    "module": "commonjs",');
  lines.push('    "lib": ["ES2020"],');
  lines.push('    "strict": true,');
  lines.push('    "esModuleInterop": true');
  lines.push('  }');
  lines.push('}');
  lines.push('```\n');

  lines.push('**playwright.config.ts:**');
  lines.push('```typescript');
  lines.push('import { defineConfig } from "@playwright/test";');
  lines.push('');
  lines.push('export default defineConfig({');
  lines.push('  testDir: "./tests",');
  lines.push('  use: {');
  lines.push('    baseURL: "https://your-website.com",');
  lines.push('    screenshot: "only-on-failure",');
  lines.push('    video: "retain-on-failure"');
  lines.push('  }');
  lines.push('});');
  lines.push('```\n');

  lines.push('### 4. Add Generated Files\n');
  lines.push(`1. Save generated class to: \`pages/${className}.ts\``);
  lines.push(`2. Save test file to: \`tests/${className}.spec.ts\``);
  lines.push('3. Update baseURL in playwright.config.ts\n');

  lines.push('### 5. Run Tests\n');
  lines.push('```bash');
  lines.push('npx playwright test               # Run all tests');
  lines.push(`npx playwright test ${className}  # Run specific test`);
  lines.push('npx playwright test --headed      # Run with browser visible');
  lines.push('npx playwright test --debug       # Debug mode');
  lines.push('```\n');

  lines.push('## 📚 Useful Links\n');
  lines.push('- [Playwright Documentation](https://playwright.dev)');
  lines.push('- [Page Object Model](https://playwright.dev/docs/test-pom)');
  lines.push('- [Running Tests](https://playwright.dev/docs/running-tests)\n');

  lines.push('## 💡 Tips\n');
  lines.push('- Import your Page Object: `import { ' + className + ' } from "../pages/' + className + '";`');
  lines.push('- Create one Page Object per page/component');
  lines.push('- Keep tests in tests/ and Page Objects in pages/');
  lines.push('- Commit both to version control\n');

  return lines.join('\n');
}

function buildJavaScriptProjectStructure(className: string): string {
  const lines = [
    '# Project Setup\n',
    '```',
    'my-test-project/',
    '├── pages/',
    `│   └── ${className}.js`,
    '├── tests/',
    `│   └── ${className}.spec.js`,
    '├── package.json',
    '└── playwright.config.js',
    '```\n',
    '## Quick Setup\n',
    '```bash',
    'npm init -y',
    'npm install --save-dev @playwright/test',
    'npx playwright install',
    '```\n',
  ];
  return lines.join('\n');
}

function buildPythonProjectStructure(className: string): string {
  const lines = [
    '# Project Setup (Python)\n',
    '```',
    'my-test-project/',
    '├── pages/',
    `│   └── ${pythonModuleName(className)}.py`,
    '├── tests/',
    `│   └── test_${pythonModuleName(className)}.py`,
    '├── requirements.txt',
    '└── pytest.ini',
    '```\n',
    '## Quick Setup\n',
    '```bash',
    'python -m venv venv',
    'source venv/bin/activate  # On Windows: venv\\Scripts\\activate',
    'pip install playwright pytest pytest-asyncio',
    'playwright install',
    '```\n',
    '## Run Tests\n',
    '```bash',
    'python -m pytest tests/',
    '```\n',
  ];
  return lines.join('\n');
}
