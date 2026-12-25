import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { GeneratorOptions, GeneratorResult, Language, Locator } from '../shared/types.js';
import { buildExampleTest } from './example-test.js';
import { buildFormMethods, findForms, type Form } from './forms.js';
import { buildGuide, buildProjectFiles } from './project.js';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

export interface ElementInfo {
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
  // Index of the document that contains the element: the page or one of its frames
  index: LocatorIndex;
  frames: string[];
  // Not displayed when the page opens, e.g. because it is in a closed dialog
  hidden: boolean;
  // Ignored by getByRole, because it is hidden or has aria-hidden
  roleHidden: boolean;
  // Displayed, but the user cannot click on it, e.g. because something else is on top
  covered: boolean;
}

interface Label {
  text: string;
  // Includes the content of nested controls, which Playwright treats as part of the label
  fullText: string;
}

// The locators of the class by name, each with the element that it was made for
export type Locators = Record<string, Locator & { element: ElementInfo }>;

/** The input cannot be used as it is; the message tells the user why. */
export class InvalidInputError extends Error {}

// Set by render-page.ts on elements that are not displayed ("hidden") or not clickable ("covered")
export const STATE_ATTRIBUTE = 'data-pog-state';

const MAX_FRAME_DEPTH = 5;

// Address in the generated code if the user did not give one
export const EXAMPLE_URL = 'https://example.com';

// Elements by locator kind and the value that this kind of locator is compared with
type LocatorIndex = Map<string, { values: Map<string, ElementInfo[]>; searchText?: string }>;

const LABELABLE_TAGS = new Set(['button', 'input', 'meter', 'output', 'progress', 'select', 'textarea']);

const BUTTON_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image']);

// Explicit roles whose accessible name comes from their text
const NAMED_ROLES = new Set([
  'button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio',
]);

// Explicit roles that make any element a control
const CONTROL_ROLES = new Set([
  'button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'switch', 'checkbox', 'radio',
  'combobox', 'textbox', 'searchbox',
]);

// Tags that make a good starting point for a locator if the page has only one of them
const LANDMARK_TAGS = new Set(['header', 'nav', 'main', 'aside', 'footer', 'dialog', 'form']);

// Ids that UI libraries number anew on every page load or build
const GENERATED_ID =
  /^[:«_]r[\da-z]*[:»_]|^(radix-|headlessui-|mui-|ember|mat-|cdk-|react-select-|downshift-|ext-gen|gwt-uid-).*\d|[\da-f]{8}-[\da-f]{4}-/i;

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

export function generatePageObject(
  html: string,
  className: string,
  language: Language = 'typescript',
  { pageUrl, names = {}, exclude = [] }: GeneratorOptions = {}
): GeneratorResult {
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

    const elements = extractInteractiveElements(trimmedHtml);

    if (elements.length === 0) {
      warnings.push('No interactive elements found in HTML. Add buttons, inputs, or links.');
    }

    const all = generateLocators(elements, language, names, exclude, warnings);
    const included = all.filter((entry) => entry.included);
    const locators: Locators = Object.fromEntries(
      included.map(({ base, locator, element }) => [`${base}Locator`, { ...locator, element }])
    );
    const memberName = (base: string) => (language === 'python' ? pythonCase(base) : `${base}Locator`);
    const forms = findForms(locators, language);
    const code = buildClass(className, locators, generateMethods(locators, forms, language, pageUrl), language);
    const exampleTest = buildExampleTest(className, locators, forms, language, pageUrl);
    const fileName = buildFileName(className, language);
    const files = buildProjectFiles(className, fileName, code, exampleTest, language);

    return {
      code,
      fileName,
      exampleTest,
      projectStructure: buildGuide(files, language),
      files,
      elementCount: elements.length,
      locatorsGenerated: included.length,
      locators: included.map(({ base, locator, element }) => ({
        name: memberName(base),
        code: renderLocator(locator, language),
        locator,
        ...(element.hidden && { hidden: true }),
      })),
      elements: all.map(({ base, locator, element, id, included }) => ({
        id,
        name: language === 'python' ? pythonCase(base) : base,
        code: renderLocator(locator, language),
        included,
        hidden: element.hidden,
      })),
      warnings,
    };
  } catch (error) {
    if (error instanceof InvalidInputError) throw error;
    throw new Error(`Failed to generate Page Object: ${String(error)}`);
  }
}

function extractInteractiveElements(html: string, frames: string[] = [], frameHidden = false): ElementInfo[] {
  const nodes = [...walk(parse(html))].filter(isElement);
  const labels = findLabels(nodes);
  const elements: (ElementInfo | { frame: Element; hidden: boolean })[] = [];
  const index: LocatorIndex = new Map();
  const hidden = new Set<Node>();
  const roleHidden = new Set<Node>();

  nodes.forEach((node) => {
    const parent = node.parentNode as Element;
    if (hidden.has(parent) || isNotDisplayed(node, parent)) hidden.add(node);
    if (hidden.has(node) || roleHidden.has(parent) || getAttr(node, 'aria-hidden') === 'true') roleHidden.add(node);

    const info: ElementInfo = {
      ...describeElement(node, labels.get(node)),
      index,
      frames,
      hidden: frameHidden || hidden.has(node),
      roleHidden: roleHidden.has(node),
      covered: getAttr(node, STATE_ATTRIBUTE) === 'covered',
    };
    if (isInteractive(node)) {
      elements.push(info);
    } else if (node.tagName === 'iframe' && getAttr(node, 'srcdoc') && frames.length < MAX_FRAME_DEPTH) {
      elements.push({ frame: node, hidden: info.hidden });
    }

    // Other elements are indexed as well, because locators can match them too
    const add = (kind: string, value: string) => {
      const entry = index.get(kind) ?? { values: new Map<string, ElementInfo[]>() };
      const matches = entry.values.get(value) ?? [];
      matches.push(info);
      entry.values.set(value, matches);
      index.set(kind, entry);
    };
    getCandidates(info, true).forEach(({ kind, indexedValue }) => add(kind, indexedValue));
    getLandmarkSelectors(node).forEach((selector) => add('landmark', selector));
    const rowRole = getRowRole(node);
    if (rowRole) add('row', rowRole);
  });

  return elements.flatMap((item) =>
    'frame' in item
      ? extractInteractiveElements(getAttr(item.frame, 'srcdoc')!, [...frames, frameSelector(item.frame, index)], item.hidden)
      : item
  );
}

function isNotDisplayed(el: Element, parent: Node | null): boolean {
  return getAttr(el, 'hidden') !== undefined
    || getAttr(el, STATE_ATTRIBUTE) === 'hidden'
    || (el.tagName === 'dialog' && getAttr(el, 'open') === undefined)
    || (parent?.nodeName === 'details' && el.tagName !== 'summary' && getAttr(parent as Element, 'open') === undefined)
    || /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(getAttr(el, 'style') ?? '');
}

function frameSelector(el: Element, index: LocatorIndex): string {
  const id = stableId(el);
  if (id) return idSelector(id);
  const siblings = [...walk(rootOf(el))].filter(isElement).filter((node) => node.tagName === 'iframe');
  for (const name of ['data-testid', 'name', 'title', 'src']) {
    const value = getAttr(el, name);
    if (value && siblings.filter((node) => getAttr(node, name) === value).length === 1) {
      return `iframe[${name}=${cssString(value)}]`;
    }
  }
  return buildCssPath(el, index);
}

function rootOf(node: Node): Node {
  let root = node;
  while ('parentNode' in root && root.parentNode) root = root.parentNode;
  return root;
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

export function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((attr) => attr.name === name)?.value;
}

// The id, unless it looks like one that changes with every page load
function stableId(el: Element): string | undefined {
  const id = getAttr(el, 'id');
  return id && !GENERATED_ID.test(id) ? id : undefined;
}

export function getText(node: Node, skipContent?: (node: Node) => boolean): string {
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
  return ['button', 'textarea', 'select'].includes(el.tagName) || CONTROL_ROLES.has(getAttr(el, 'role') ?? '');
}

function describeElement(el: Element, label: Label | undefined) {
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
    id: stableId(el),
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

interface LocatorEntry {
  // Position of the element on the page, which stays the same when elements are renamed or excluded
  id: number;
  base: string;
  locator: Locator;
  element: ElementInfo;
  included: boolean;
}

function generateLocators(
  elements: ElementInfo[],
  language: Language,
  names: Record<number, string>,
  exclude: number[],
  warnings: string[]
): LocatorEntry[] {
  const entries: LocatorEntry[] = [];
  const usedNames = new Set<string>();
  const counters = new Map<string, number>();
  const ambiguous = new Map<string, number>();
  const unnamed: string[] = [];
  const excluded = new Set(exclude);
  const inRows = new Set<ElementInfo>();
  const inEqualRows = new Set<ElementInfo>();

  elements.forEach((el, idx) => {
    // One locator with the row as a parameter stands for this element in all rows
    if (inRows.has(el)) return;

    const generated = generateLocator(el);
    if (!generated) {
      warnings.push(`Could not generate locator for element at index ${idx}`);
      return;
    }
    let { locator, matches } = generated;
    let suffix = '';
    if (matches.length > 1) {
      const members = inEqualRows.has(el) ? [] : findInRows(el, matches);
      const row = members.length > 0 ? describeRow(members) : undefined;
      members.forEach((member) => (row ? inRows : inEqualRows).add(member));
      const scope = row ? undefined : findScope(el);
      if (row) {
        locator = { ...locator, row };
        suffix = 'InRow';
      } else if (scope) {
        locator = scope;
      } else {
        if (!excluded.has(idx)) {
          const code = renderLocator(locator, language);
          ambiguous.set(code, (ambiguous.get(code) ?? 0) + 1);
        }
        locator = { ...locator, nth: matches.indexOf(el) };
      }
    } else if (!isUnnamedControl(el) && getOptions(el, true).every((option) => option.matches.length > 1)) {
      // Once a dialog or menu opens, a hidden element with the same name would match as well
      locator = findScope(el) ?? locator;
    }
    if (el.frames.length > 0) locator = { ...locator, frames: el.frames };

    const autoName = generateLocatorName(el, idx, suffix, usedNames, counters, language);
    const base = names[idx] === undefined ? autoName : checkName(names[idx], language);
    if (isUnnamedControl(el) && !excluded.has(idx)) {
      unnamed.push(language === 'python' ? pythonCase(base) : `${base}Locator`);
    }
    entries.push({ id: idx, base, locator, element: el, included: !excluded.has(idx) });
  });

  const members = new Set<string>();
  entries.filter((entry) => entry.included).forEach(({ base }) => {
    memberNames(base, language).forEach((member) => {
      if (members.has(member)) throw new InvalidInputError(`The name "${base}" is used by two elements. Please choose a different name.`);
      members.add(member);
    });
  });

  ambiguous.forEach((count, code) => {
    warnings.push(`${count} locator(s) use ${code} with a position (nth), because it matches several elements. A data-testid would be more stable.`);
  });

  if (unnamed.length > 0) {
    const shown = unnamed.slice(0, 5).join(', ') + (unnamed.length > 5 ? ', ...' : '');
    warnings.push(`${unnamed.length} button(s) or link(s) have no text, label, id or test id, so they use CSS that may break when the page changes: ${shown}. Add an aria-label or a data-testid.`);
  }

  return entries;
}

// Name that the user chose for an element
function checkName(name: string, language: Language): string {
  const base = name.trim().replace(/Locator$/, '');
  if (!/^[A-Za-z_]\w*$/.test(base)) {
    throw new InvalidInputError(`"${name}" cannot be used as a name. Use letters, numbers and underscores, and start with a letter.`);
  }
  if (isReserved(base, language)) {
    throw new InvalidInputError(`The name "${name}" is reserved. Please choose a different name.`);
  }
  return base;
}

function isReserved(base: string, language: Language): boolean {
  const reserved = language === 'python' ? PYTHON_RESERVED_MEMBERS : RESERVED_MEMBERS;
  return reserved.has(memberNames(base, language)[0]);
}

function generateLocatorName(
  el: ElementInfo, idx: number, suffix: string, usedNames: Set<string>, counters: Map<string, number>, language: Language
): string {
  // The first attribute that yields a usable identifier wins
  const name = el.type === 'radio' && el.name && el.value ? `${el.name} ${el.value}` : el.name;
  const sources = [el.dataTestId, el.id, name, el.placeholder, el.text.slice(0, 25), el.label?.text];
  let base = (sources.map((source) => camelCase(source)).find((name) => name) || `element${idx}`) + suffix;

  if (isReserved(base, language)) {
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
  return finalBase;
}

// Class members that an element adds: a getter and a locator function, or a single Python property
export function memberNames(base: string, language: Language): string[] {
  return language === 'python' ? [snakeCase(base)] : [base, `${base}Locator`];
}

// Picks the first candidate that matches only this element, or the preferred one if none does
function generateLocator(el: ElementInfo): { locator: Locator; matches: ElementInfo[] } | null {
  const options = getOptions(el);
  const unique = options.find(({ matches }) => matches.length === 1);
  if (isUnnamedControl(el)) {
    return unique ?? { locator: { method: 'locator', value: buildCssPath(el.node, el.index) }, matches: [el] };
  }
  return unique ?? options[0] ?? null;
}

// Possible locators of an element with the elements that each of them matches when the page opens, or at any time
function getOptions(el: ElementInfo, includeHidden = false): { locator: Locator; matches: ElementInfo[] }[] {
  return getCandidates(el).map(({ kind, indexedValue, locator }) => {
    const entry = el.index.get(kind)!;
    let matches = entry.values.get(indexedValue)!;
    if (locator.method === 'getByRole' && !el.roleHidden && !includeHidden) {
      matches = matches.filter((match) => !match.roleHidden);
    }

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
}

// CSS selectors for a part of the page such as a dialog, first by its kind and then also by its name
function getLandmarkSelectors(el: Element): string[] {
  const role = getAttr(el, 'role') ?? '';
  const selector = ['dialog', 'alertdialog'].includes(role) ? `[role="${role}"]` : LANDMARK_TAGS.has(el.tagName) && el.tagName;
  if (!selector) return [];
  const names = ['name', 'aria-label'].filter((name) => getAttr(el, name));
  return [selector, ...names.map((name) => `${selector}[${name}=${cssString(getAttr(el, name)!)}]`)];
}

function getRowRole(el: Element): 'row' | 'listitem' | undefined {
  const role = getAttr(el, 'role') ?? { tr: 'row', li: 'listitem' }[el.tagName];
  return role === 'row' || role === 'listitem' ? role : undefined;
}

function* ancestors(el: Element): Generator<Element> {
  let node = el.parentNode;
  while (node && isElement(node)) {
    yield node;
    node = node.parentNode;
  }
}

// The only table row or list item around an element
function rowOf({ node }: ElementInfo): Element | undefined {
  const rows = [...ancestors(node)].filter(getRowRole);
  return rows.length === 1 ? rows[0] : undefined;
}

// Finds the matches that are in table rows or list items like the element, if each of them has its own
function findInRows(el: ElementInfo, matches: ElementInfo[]): ElementInfo[] {
  const row = rowOf(el);
  if (!row || el.hidden) return [];
  const members = matches.filter((match) => {
    const other = rowOf(match);
    return other && getRowRole(other) === getRowRole(row);
  });
  return members.length > 1 && new Set(members.map(rowOf)).size === members.length ? members : [];
}

// Finds a text that tells one of the rows apart from all others, or undefined if they have the same texts
function describeRow(members: ElementInfo[]): Locator['row'] {
  const role = getRowRole(rowOf(members[0])!)!;
  const allRows = members[0].index.get('row')!.values.get(role)!
    .map(({ node }) => ({ node, text: getText(node).toLowerCase() }));
  for (const member of members) {
    const row = rowOf(member)!;
    const text = [...walk(row)]
      .filter((node) => node.nodeName === '#text')
      .map((node) => getText(node))
      .find((value) => value && !allRows.some((other) => other.node !== row && other.text.includes(value.toLowerCase())));
    if (text) return { role, text };
  }
  return undefined;
}

// Looks for the closest ancestor that is easy to locate and in which a candidate matches only this element
function findScope(el: ElementInfo): Locator | undefined {
  const isOnly = (kind: string, value: string) => el.index.get(kind)?.values.get(value)?.length === 1;
  const options = getOptions(el, true);

  for (const ancestor of ancestors(el.node)) {
    const id = stableId(ancestor);
    const testId = getAttr(ancestor, 'data-testid');
    let scope: string | undefined;
    if (testId && isOnly('getByTestId:', testId)) scope = `[data-testid=${cssString(testId)}]`;
    else if (id && isOnly('locator:', idSelector(id))) scope = idSelector(id);
    else scope = getLandmarkSelectors(ancestor).find((selector) => isOnly('landmark', selector));
    if (!scope) continue;

    const found = options.find(({ matches }) =>
      matches.every((match) => match === el || ![...ancestors(match.node)].includes(ancestor))
    );
    if (found) return { ...found.locator, scope };
  }
  return undefined;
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
    const id = stableId(node);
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

export function renderLocator(locator: Locator, language: Language): string {
  const steps = (locator.frames ?? []).map((frame) => renderCall('frameLocator', frame, {}, language));
  if (locator.scope) {
    steps.push(renderCall('locator', locator.scope, {}, language));
  }
  if (locator.row) {
    // The text of the row is a parameter of the generated member
    steps.push(language === 'python'
      ? `get_by_role("${locator.row.role}").filter(has_text=row_text)`
      : `getByRole('${locator.row.role}').filter({ hasText: rowText })`);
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

function generateMethods(locators: Locators, forms: Form[], language: Language, pageUrl: string = EXAMPLE_URL): string[] {
  const formMethods = buildFormMethods(forms, language);
  if (language === 'python') {
    return [
      `    def goto(self, url=${quote(pageUrl, language)}):`,
      `        self.page.goto(url)`,
      ``,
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
  methods.push(
    `  async goto(url = ${quote(pageUrl, language)}) {`,
    `    await this.page.goto(url);`,
    `  }`,
    ``
  );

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

// Common action methods of TypeScript and JavaScript classes, which differ only in the type annotations
function generateScriptMethods(language: Language): string[] {
  const target = language === 'typescript' ? 'locatorFn: () => any' : 'locatorFn';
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

function buildClass(className: string, locators: Locators, methods: string[], language: Language = 'typescript'): string {
  if (language === 'python') return buildPythonClass(className, locators, methods);
  if (language === 'javascript') return buildJavaScriptClass(className, locators, methods);
  return buildTypeScriptClass(className, locators, methods);
}

function buildTypeScriptClass(className: string, locators: Locators, methods: string[]): string {
  let code = `import { Page } from '@playwright/test';\n\nexport class ${className} {\n  constructor(private page: Page) {}\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `  ${name} = (${locator.row ? 'rowText: string | RegExp' : ''}) => this.page.${renderLocator(locator, 'typescript')};`
  );
  code += locatorLines.join('\n');
  code += '\n\n';
  code += methods.join('\n');
  code += '\n}';

  return code;
}

function buildJavaScriptClass(className: string, locators: Locators, methods: string[]): string {
  let code = `class ${className} {\n  constructor(page) {\n    this.page = page;\n  }\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `  ${name} = (${locator.row ? 'rowText' : ''}) => this.page.${renderLocator(locator, 'javascript')};`
  );
  code += locatorLines.join('\n');
  code += '\n\n';
  code += methods.join('\n');
  code += `\n}\n\nmodule.exports = ${className};`;

  return code;
}

function buildPythonClass(className: string, locators: Locators, methods: string[]): string {
  let code = `from playwright.sync_api import Page\n\nclass ${className}:\n    def __init__(self, page: Page):\n        self.page = page\n\n`;

  const locatorLines = Object.entries(locators).map(([name, locator]) => {
    const definition = locator.row
      ? `    def ${pythonCase(name)}(self, row_text):`
      : `    @property\n    def ${pythonCase(name)}(self):`;
    return `${definition}\n        return self.page.${renderLocator(locator, 'python')}`;
  });
  code += locatorLines.join('\n\n');
  code += '\n\n';
  code += methods.join('\n');

  return code;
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

function buildFileName(className: string, language: Language): string {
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

function cssString(str: string): string {
  return `"${str.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
}

// Text as a string literal of the language
export function quote(str: string, language: Language): string {
  return language === 'python' ? JSON.stringify(str) : `'${escapeString(str)}'`;
}

function escapeString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}
