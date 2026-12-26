import { buildExampleTest } from './example-test.js';
import type {
  Changes, GeneratorOptions, GeneratorResult, Language, Locator, PageSettings, SavedElement, SavedPage, Strategy, StyleSettings,
} from '../shared/types.js';
import { buildClass, buildFileName, camelCase, componentMember, cssString, isReserved, memberNames, pythonCase, renderLocator, snakeCase } from './code.js';
import {
  ancestors, displayedChildren, getAttr, getText, isElement, parentElement, parseHtml, shadowRootOf, walk, type Element, type Node,
} from './dom.js';
import { closestForm, findForms, isSubmitButton } from './forms.js';
import { buildGuide, buildProjectFiles } from './project.js';
import { hashOfGeneratedPart } from './source-code.js';

export interface ElementInfo {
  node: Element;
  tag: string;
  type?: string;
  name?: string;
  id?: string;
  value?: string;
  // Accessible name from the content
  text: string;
  // Text for getByText
  ownText: string;
  placeholder?: string;
  label?: Label;
  role?: string;
  dataTestId?: string;
  // Index of the document that contains the element: the page or one of its frames
  index: LocatorIndex;
  style: StyleSettings;
  // The part of the page that the class is for, if it is not for all of it
  root?: Element;
  frames: string[];
  // Not displayed when the page opens, e.g. because it is in a closed dialog
  hidden: boolean;
  // Ignored by getByRole, because it is hidden or has aria-hidden
  roleHidden: boolean;
  // Displayed, but the user cannot click on it, e.g. because something else is on top
  covered: boolean;
  // In a part with its own class
  leftOut: boolean;
}

interface Label {
  text: string;
  // Includes the content of nested controls, which Playwright treats as part of the label
  fullText: string;
  // Name of the control for getByRole. Unlike the text for getByLabel, it includes the content of slots.
  name: string;
}

// The locators of the class by name, each with the element that it was made for
export type Locators = Record<string, Locator & { element: ElementInfo }>;

/** The input cannot be used as it is; the message tells the user why. */
export class InvalidInputError extends Error {}

// Set by render-page.ts on elements that are not displayed ("hidden") or not clickable ("covered")
export const STATE_ATTRIBUTE = 'data-pog-state';

// Set by render-page.ts on elements in a control that do not continue the line of text around them
export const BLOCK_ATTRIBUTE = 'data-pog-block';

const BLOCK_TAGS = new Set(['br', 'div', 'p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'table', 'tr', 'td', 'th', 'img']);

// Set by render-page.ts on the parts of the page that the user selected: a JSON list of the selectors
export const PART_ATTRIBUTE = 'data-pog-part';

export const DEFAULT_TEST_ID = 'data-testid';

// Attributes that other test tools use for the same purpose
const OTHER_TEST_IDS = ['data-test', 'data-test-id', 'data-qa', 'data-cy', 'data-e2e', 'data-automation-id'];

const MAX_FRAME_DEPTH = 5;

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

// Tags of parts that usually are the same on all pages
const SHARED_TAGS = new Set(['header', 'nav', 'aside', 'footer']);

// Ids that UI libraries number anew on every page load or build
const GENERATED_ID =
  /[:«]r[\da-z]*[:»]|^_r_[\da-z]+_|^(radix-|headlessui-|mui-|ember|mat-|cdk-|react-select-|downshift-|ext-gen|gwt-uid-|rc[-_]|el-id-|chakra-|v-|reka-|bits-|tippy-|popper-).*\d|^(input|checkbox|radio|switch|select|menu)-v?-?\d+$|[\da-f]{8}-[\da-f]{4}-/i;

export function generatePageObject(
  html: string,
  className: string,
  language: Language = 'typescript',
  { pageUrl, names = {}, exclude, settings: givenSettings = {}, previous, previousComponents, reserved = [], component = false }: GeneratorOptions = {}
): GeneratorResult {
  const warnings: string[] = [];
  // Names of attributes are in lower case in parsed HTML
  const testIdAttribute = givenSettings.testIdAttribute?.toLowerCase();
  const settings = { ...givenSettings, ...(testIdAttribute && { testIdAttribute }) };

  try {
    if (!html || typeof html !== 'string') {
      throw new Error('HTML must be a non-empty string');
    }

    const trimmedHtml = html.trim();
    if (trimmedHtml.length === 0) {
      throw new Error('HTML cannot be empty');
    }

    const page = readPage(trimmedHtml, settings);
    const { elements, components } = page;
    const elementCount = elements.filter(({ leftOut }) => !leftOut).length;

    if (elementCount === 0) {
      warnings.push('No interactive elements found in HTML. Add buttons, inputs, or links.');
    }
    if (page.otherTestId) {
      warnings.push(`The page has ${page.otherTestId} attributes. Set it as the test id attribute to use them in the locators.`);
    }

    if (page.hasOpenDialog && settings.click?.length) {
      warnings.push('A dialog is open on the page. To get a class for the dialog only, limit it to the part [role="dialog"].');
    }

    const members = [...reserved, ...components.map((name) => componentMember(name, language))];
    const all = generateLocators(elements, language, { names, exclude, previous, members, naming: settings.naming }, warnings);
    const included = all.filter((entry) => entry.included);
    const locators: Locators = Object.fromEntries(
      included.map(({ base, locator, element }) => [`${base}Locator`, { ...locator, element }])
    );
    const memberName = (base: string) => (language === 'python' ? pythonCase(base) : `${base}Locator`);
    const forms = findForms(locators, language, members);
    const content = { forms, pageUrl, components, isComponent: component };
    const code = buildClass(className, locators, content, language);
    const exampleTest = component ? '' : buildExampleTest(className, locators, forms, language, pageUrl, settings);
    const fileName = buildFileName(className, language);
    const state: SavedPage = {
      version: 1,
      name: className,
      language,
      ...(pageUrl && { url: pageUrl }),
      ...(component && { component }),
      settings,
      elements: all.map(({ base, included, locator, element }) => describeSaved(base, included, locator, element)),
      hash: hashOfGeneratedPart(code)!,
    };
    const componentFiles = components.flatMap((name) =>
      generatePageObject(html, name, language, {
        pageUrl,
        component: true,
        previous: previousComponents?.[name],
        settings: { ...settings, within: settings.components![name], components: undefined },
      }).files.filter(({ kind }) => kind !== 'config')
    );
    const files = buildProjectFiles(className, fileName, code, exampleTest, language, state, componentFiles);

    return {
      code,
      fileName,
      exampleTest,
      projectStructure: component ? '' : buildGuide(files, language, settings),
      files,
      elementCount,
      locatorsGenerated: included.length,
      locators: included.map(({ base, locator, element }) => ({
        name: memberName(base),
        code: renderLocator(locator, language),
        locator,
        ...(element.hidden && { hidden: true }),
      })),
      elements: all.map(({ base, locator, element, id, included }) => ({
        id,
        name: shownName(base, language),
        code: renderLocator(locator, language),
        included,
        hidden: element.hidden,
        kind: getKind(element),
        fragile: locator.nth !== undefined || isUnnamedControl(element),
      })),
      parts: page.parts,
      ...(previous && { changes: compare(previous, all, language) }),
      warnings,
    };
  } catch (error) {
    if (error instanceof InvalidInputError) throw error;
    throw new Error(`Failed to generate Page Object: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Name of an element for the user
const shownName = (base: string, language: Language) => (language === 'python' ? snakeCase(base) : base);

// First and last position of an element and its content in the page
const positions = new WeakMap<Node, [number, number]>();

function contains(outer: Element, inner: Element): boolean {
  const [start, end] = positions.get(outer)!;
  const position = positions.get(inner)![0];
  return position > start && position <= end;
}

interface ParsedPage {
  elements: ElementInfo[];
  // Names of the components that the page has
  components: string[];
  parts: GeneratorResult['parts'];
  otherTestId?: string;
  hasOpenDialog: boolean;
}

function readPage(html: string, settings: PageSettings): ParsedPage {
  const nodes = [...walk(parseHtml(html))].filter(isElement);
  let root: Element | undefined;
  if (settings.within) {
    const found = findParts(nodes, settings.within);
    if (found.length !== 1) {
      throw new InvalidInputError(
        `The selector "${settings.within}" ${found.length === 0 ? 'matches nothing' : `matches ${found.length} parts`} on the page. It must match exactly one part.`
      );
    }
    root = found[0];
  }
  const components = Object.entries(settings.components ?? {}).flatMap(([name, selector]) => {
    const found = findParts(nodes, selector);
    return found.length === 1 && found[0] !== root ? [{ name, node: found[0] }] : [];
  });
  const elements = extractInteractiveElements(nodes, settings, { root, leaveOut: components.map(({ node }) => node) });
  const testId = settings.testIdAttribute ?? DEFAULT_TEST_ID;
  const count = (name: string) => nodes.filter((node) => getAttr(node, name)).length;

  return {
    elements,
    components: components.map(({ name }) => name),
    parts: root ? [] : findSharedParts(nodes, elements),
    hasOpenDialog: !root && findOpenDialog(nodes) !== undefined,
    otherTestId: count(testId) > 0 ? undefined : OTHER_TEST_IDS.find((name) => count(name) > 0),
  };
}

// Parts that a selector of the user matches. render-page.ts marks them; simple selectors work without a browser.
function findParts(nodes: Element[], selector: string): Element[] {
  const marked = nodes.filter((node) => (JSON.parse(getAttr(node, PART_ATTRIBUTE) || '[]') as string[]).includes(selector));
  if (marked.length > 0) return marked;
  return nodes.filter((node) => {
    const id = getAttr(node, 'id');
    return getLandmarkSelectors(node).includes(selector) || (id && idSelector(id) === selector);
  });
}

/** Whether the generator finds all the parts by itself. */
export function hasParts(html: string, selectors: string[]): boolean {
  const nodes = [...walk(parseHtml(html))].filter(isElement);
  return selectors.every((selector) => findParts(nodes, selector).length > 0);
}

// Headers, menus and footers with controls
function findSharedParts(nodes: Element[], elements: ElementInfo[]): GeneratorResult['parts'] {
  const landmarks = nodes.filter((node) => SHARED_TAGS.has(node.tagName));
  const found: Element[] = [];
  return landmarks.flatMap((node) => {
    if ([...ancestors(node)].some((ancestor) => found.includes(ancestor) || ['main', 'article', 'dialog'].includes(ancestor.tagName))) return [];
    const selector = getLandmarkSelectors(node).find((value) => findParts(landmarks, value).length === 1);
    const count = elements.filter((el) => el.frames.length === 0 && contains(node, el.node)).length;
    if (!selector || count < 2) return [];
    found.push(node);
    const label = selector === node.tagName ? '' : camelCase(getAttr(node, 'aria-label') ?? getAttr(node, 'name'));
    const words = [label, { aside: 'sidebar' }[node.tagName] ?? node.tagName].filter(Boolean);
    return [{ name: `${words.map((word) => word[0].toUpperCase() + word.slice(1)).join('')}Component`, selector, count }];
  });
}

interface ExtractOptions {
  // Part of the page to look for elements in
  root?: Element;
  // Parts that have their own class. Their elements still count as matches of a locator and keep their ids.
  leaveOut?: Element[];
  frames?: string[];
  frameHidden?: boolean;
  isLeftOut?: boolean;
}

function extractInteractiveElements(
  nodes: Element[], style: StyleSettings, 
  { root, leaveOut = [], frames = [], frameHidden = false, isLeftOut = false }: ExtractOptions
): ElementInfo[] {
  const labels = findLabels(nodes);
  const elements: (ElementInfo | { frame: Element; hidden: boolean; isLeftOut: boolean })[] = [];
  const index: LocatorIndex = new Map();
  const hidden = new Set<Node>();
  const roleHidden = new Set<Node>();

  // While a dialog is open, libraries set aria-hidden on the page behind it
  const isBehindDialog = findOpenDialog(nodes) !== undefined;

  nodes.forEach((node, i) => positions.set(node, [i, i]));
  for (let i = nodes.length - 1; i >= 0; i--) {
    const parent = positions.get(parentElement(nodes[i])!);
    if (parent) parent[1] = Math.max(parent[1], positions.get(nodes[i])![1]);
  }

  nodes.forEach((node) => {
    const parent = parentElement(node)!;
    if (hidden.has(parent) || isNotDisplayed(node, parent)) hidden.add(node);
    if (hidden.has(node) || roleHidden.has(parent) || getAttr(node, 'aria-hidden') === 'true') roleHidden.add(node);
    if (root && !contains(root, node)) return;

    const info: ElementInfo = {
      ...describeElement(node, labels.get(node), style.testIdAttribute),
      index,
      style,
      root,
      frames,
      hidden: frameHidden || hidden.has(node) || (isBehindDialog && roleHidden.has(node)),
      roleHidden: roleHidden.has(node),
      covered: getAttr(node, STATE_ATTRIBUTE) === 'covered',
      leftOut: isLeftOut || leaveOut.some((part) => part === node || contains(part, node)),
    };
    if (isInteractive(node)) {
      // Libraries hide the native controls behind their own from the user in this way
      const isForUser = !info.roleHidden || (info.hidden && getAttr(node, 'aria-hidden') !== 'true') || getAttr(node, 'tabindex') !== '-1';
      if (isForUser) elements.push(info);
    } else if (node.tagName === 'iframe' && getAttr(node, 'srcdoc') && frames.length < MAX_FRAME_DEPTH) {
      elements.push({ frame: node, hidden: info.hidden, isLeftOut: info.leftOut });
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

  return elements.flatMap((item) => {
    if (!('frame' in item)) return item;
    const content = [...walk(parseHtml(getAttr(item.frame, 'srcdoc')!))].filter(isElement);
    return extractInteractiveElements(content, style, {
      frames: [...frames, frameSelector(item.frame, nodes, index, root, style.testIdAttribute)],
      frameHidden: item.hidden,
      isLeftOut: item.isLeftOut,
    });
  });
}

function findOpenDialog(nodes: Element[]): Element | undefined {
  return nodes.find((node) =>
    ['dialog', 'alertdialog'].includes(getAttr(node, 'role') ?? node.tagName)
    && ![node, ...ancestors(node)].some((el) => isNotDisplayed(el, parentElement(el)) || getAttr(el, 'aria-hidden') === 'true')
  );
}

function isNotDisplayed(el: Element, parent: Element | undefined): boolean {
  return getAttr(el, 'hidden') !== undefined
    || getAttr(el, STATE_ATTRIBUTE) === 'hidden'
    || (el.tagName === 'dialog' && getAttr(el, 'open') === undefined)
    || (parent?.tagName === 'details' && el.tagName !== 'summary' && getAttr(parent, 'open') === undefined)
    || /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(getAttr(el, 'style') ?? '');
}

function frameSelector(el: Element, nodes: Element[], index: LocatorIndex, root: Element | undefined, testId = DEFAULT_TEST_ID): string {
  const id = stableId(el);
  if (id && index.get('locator:')?.values.get(idSelector(id))?.length === 1) return idSelector(id);
  const siblings = nodes.filter((node) => node.tagName === 'iframe');
  for (const name of [testId, 'name', 'title', 'src']) {
    const value = name === 'src' ? stableAddress(el, name) : getAttr(el, name);
    if (value && siblings.filter((node) => getAttr(node, name) === value).length === 1) {
      return `iframe[${name}=${cssString(value)}]`;
    }
  }
  return buildCssPath(el, index, root);
}

// The id or name, unless it looks like one that changes with every page load
function getStableAttr(el: Element, attribute: 'id' | 'name'): string | undefined {
  const value = getAttr(el, attribute);
  return value && !GENERATED_ID.test(value) ? value : undefined;
}

const stableId = (el: Element) => getStableAttr(el, 'id');

// Parameters of an address that belong to one session. Everybody who can read the project would see them.
const SESSION_PARAMETER =
  /[?&#;](?:[^=&#;]*(?:token|csrf|xsrf|nonce|session|sessid|signature|secret|password|api_?key)[^=&#;]*|sid|sig|auth|jwt|ticket)=/i;

// The address of a link or frame, unless it is a different one in every session
function stableAddress(el: Element, attribute: 'href' | 'src'): string | undefined {
  const value = getAttr(el, attribute);
  return value && !SESSION_PARAMETER.test(value) ? value : undefined;
}

// Name that an element gets from its content, including icons, or else from a title
function getContentName(el: Element): string {
  let name = '';
  let childTitle = '';
  const skipContent = (child: Node) => isElement(child) && (isHidden(child) || ['select', 'textarea'].includes(child.tagName) || getIconName(child) !== undefined);
  for (const node of walk(el, skipContent, displayedChildren)) {
    if (node.nodeName === '#text') {
      name += getValue(node);
    } else if (isElement(node) && node !== el && !isHidden(node)) {
      if (BLOCK_TAGS.has(node.tagName) || getAttr(node, BLOCK_ATTRIBUTE) !== undefined) name += ' ';
      name += getIconName(node) ?? '';
      childTitle ||= getAttr(node, 'title')?.trim() ?? '';
    }
  }
  return [name, childTitle, getAttr(el, 'title') ?? ''].map((text) => text.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
}

function getValue(textNode: Node): string {
  return 'value' in textNode ? textNode.value : '';
}

function isHidden(el: Element): boolean {
  return ['style', 'script', 'noscript'].includes(el.tagName)
    || getAttr(el, 'aria-hidden') === 'true'
    || getAttr(el, 'hidden') !== undefined
    || getAttr(el, STATE_ATTRIBUTE) === 'hidden';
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

function describeElement(el: Element, label: Label | undefined, testIdAttribute = DEFAULT_TEST_ID) {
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
      : getAttr(el, 'value')?.replace(/\s+/g, ' ').trim() || defaultText || getAttr(el, 'title') || '';
  } else if (tag !== 'select' && tag !== 'textarea') {
    if (NAMED_ROLES.has(role ?? '')) text = getContentName(el);
    else if (isInteractive(el)) text = getText(el);
  }

  return {
    node: el,
    tag,
    type,
    name: getStableAttr(el, 'name'),
    id: stableId(el),
    value: getAttr(el, 'value'),
    text,
    ownText: getOwnText(el, type),
    placeholder: getAttr(el, 'placeholder'),
    label,
    role,
    dataTestId: getAttr(el, testIdAttribute),
  };
}

// Text by which getByText finds an element. Text that is only in its children counts for them, and that of a control for the control.
function getOwnText(el: Element, type: string | undefined): string {
  if (el.tagName === 'input') return type === 'submit' || type === 'button' ? (getAttr(el, 'value') ?? '').replace(/\s+/g, ' ').trim() : '';
  if (['select', 'textarea', 'script', 'style', 'noscript'].includes(el.tagName)) return '';
  if (isInteractive(el)) return getText(el);
  if (!el.childNodes.some((child) => child.nodeName === '#text' && getValue(child).trim())) return '';
  const text = getText(el);
  const isCounted = [...ancestors(el)].some((ancestor) =>
    ancestor.tagName === 'head' || (ancestor.tagName !== 'select' && isInteractive(ancestor) && getText(ancestor) === text)
  );
  return isCounted ? '' : text;
}

// Same precedence as Playwright: aria-labelledby, aria-label, then <label>
function findLabels(nodes: Element[]): Map<Element, Label> {
  const labels = new Map<Element, Label>();
  // Ids are looked up in the same shadow root only
  const byId = new Map<Element | undefined, Map<string, Element>>();
  nodes.forEach((el) => {
    const id = getAttr(el, 'id');
    if (!id) return;
    const root = shadowRootOf(el);
    const ids = byId.get(root) ?? new Map<string, Element>();
    if (!ids.has(id)) ids.set(id, el);
    byId.set(root, ids);
  });
  const findById = (el: Element, id: string) => byId.get(shadowRootOf(el))?.get(id);

  nodes.forEach((el) => {
    const labelledBy = (getAttr(el, 'aria-labelledby') ?? '').split(/\s+/).map((id) => id && findById(el, id)).find(Boolean);
    const text = (labelledBy && getText(labelledBy)) || getAttr(el, 'aria-label')?.replace(/\s+/g, ' ').trim();
    if (text) labels.set(el, { text, fullText: text, name: text });
  });

  nodes.filter((el) => el.tagName === 'label').forEach((labelEl) => {
    const target = getAttr(labelEl, 'for');
    const control = target === undefined ? findControl(labelEl) : findById(labelEl, target);
    const ownText = getText(labelEl, (node) => LABELABLE_TAGS.has(node.nodeName));
    // getByLabel ignores the content that a web component gets from the page
    const displayed = shadowRootOf(labelEl) ? getContentName(labelEl) : ownText;
    const text = displayed.includes(ownText) ? ownText : '';
    const name = text || displayed;
    if (control && name && LABELABLE_TAGS.has(control.tagName) && !labels.has(control)) {
      labels.set(control, { text, fullText: getText(labelEl), name });
    }
  });

  return labels;
}

function findControl(labelEl: Element): Element | undefined {
  for (const node of walk(labelEl)) {
    // The label belongs to the web component itself, not to the control in it
    if (shadowRootOf(node) !== shadowRootOf(labelEl)) return undefined;
    if (isElement(node) && LABELABLE_TAGS.has(node.tagName) && getAttr(node, 'type')?.toLowerCase() !== 'hidden') {
      return node;
    }
  }
  return undefined;
}

interface Candidate {
  kind: string;
  indexedValue: string;
  locator: Locator;
}

interface LocatorEntry {
  // Position of the element on the page, which stays the same when elements are renamed or excluded
  id: number;
  base: string;
  locator: Locator;
  element: ElementInfo;
  included: boolean;
  // The same element in the earlier version of the class
  previous?: SavedElement;
}

interface NamingOptions {
  names: Record<number, string>;
  exclude?: number[];
  previous?: SavedPage;
  // Names of other members of the class
  members: string[];
  naming: StyleSettings['naming'];
}

function generateLocators(
  elements: ElementInfo[], language: Language, { names, exclude, previous, members, naming }: NamingOptions, warnings: string[]
): LocatorEntry[] {
  const drafts: Draft[] = [];
  const inRows = new Set<ElementInfo>();
  const inEqualRows = new Set<ElementInfo>();

  elements.forEach((el, idx) => {
    // One locator with the row as a parameter stands for this element in all rows
    if (inRows.has(el) || el.leftOut) return;

    const { locator: first, matches } = generateLocator(el);
    let locator = first;
    let preferred: Locator | undefined;
    if (matches.length > 1) {
      const { members: rowMembers, row } = inEqualRows.has(el) ? { members: [] } : findInRows(el, matches);
      rowMembers.forEach((member) => (row ? inRows : inEqualRows).add(member));
      const scope = row ? undefined : findScope(el);
      if (row) {
        locator = { ...locator, row };
      } else if (scope) {
        locator = scope;
      } else {
        preferred = locator;
        locator = { ...locator, nth: inSearchOrder(matches).indexOf(el) };
      }
    } else if (!isUnnamedControl(el) && getOptions(el, true).every((option) => option.matches.length > 1)) {
      // Once a dialog or menu opens, a hidden element with the same name would match as well
      locator = findScope(el) ?? locator;
    }
    if (el.frames.length > 0) locator = { ...locator, frames: el.frames };
    if (el.style.within) locator = { ...locator, within: el.style.within };
    drafts.push({ idx, el, locator, preferred, name: getElementName(el, idx, naming) });
  });

  const known = previous ? matchPrevious(drafts, previous.elements) : new Map<Draft, SavedElement>();
  const excluded = new Set(exclude ?? drafts.filter((draft) => known.get(draft)?.included === false).map(({ idx }) => idx));

  // Elements keep their names, so new ones must not take them
  const usedNames = new Set([
    ...members.flatMap((name) => (language === 'python' ? memberNames(name, language) : [name])),
    ...[...known.values()].flatMap(({ name }) => memberNames(name, language)),
  ]);
  const counters = new Map<string, number>();
  const ambiguous = new Map<string, number>();
  const unnamed: string[] = [];

  const entries = drafts.map((draft): LocatorEntry => {
    const { idx, el, locator, preferred, name } = draft;
    const saved = known.get(draft);
    const autoName = saved?.name ?? makeUnique(name + (locator.row ? 'InRow' : ''), usedNames, counters, language);
    const isKept = names[idx] === undefined || names[idx] === shownName(autoName, language);
    const base = isKept ? autoName : checkName(names[idx], language);
    if (!excluded.has(idx)) {
      if (isUnnamedControl(el)) unnamed.push(language === 'python' ? snakeCase(base) : `${base}Locator`);
      if (preferred) {
        const code = renderLocator(preferred, language);
        ambiguous.set(code, (ambiguous.get(code) ?? 0) + 1);
      }
    }
    return { id: idx, base, locator, element: el, included: !excluded.has(idx), previous: saved };
  });

  const reserved = new Set(members.flatMap((name) => (language === 'python' ? memberNames(name, language) : [name])));
  const taken = new Set<string>();
  entries.filter((entry) => entry.included).forEach(({ base }) => {
    memberNames(base, language).forEach((member) => {
      if (reserved.has(member)) throw new InvalidInputError(`The name "${base}" is used by another member of the class. Please rename one of them.`);
      if (taken.has(member)) throw new InvalidInputError(`The name "${base}" is used by two elements. Please choose a different name.`);
      taken.add(member);
    });
  });

  ambiguous.forEach((count, code) => {
    warnings.push(`${count} locator(s) use ${code} with a position (nth), because it matches several elements. A test id would be more stable.`);
  });

  if (unnamed.length > 0) {
    const shown = unnamed.slice(0, 5).join(', ') + (unnamed.length > 5 ? ', ...' : '');
    warnings.push(`${unnamed.length} button(s) or link(s) have no text, label, id or test id, so they use CSS that may break when the page changes: ${shown}. Add an aria-label or a test id.`);
  }

  return entries;
}

// An element with its locator, before it gets its final name
interface Draft {
  idx: number;
  el: ElementInfo;
  locator: Locator;
  // Locator without the position, if it matches several elements
  preferred?: Locator;
  name: string;
}

function describeSaved(name: string, included: boolean, locator: Locator, el: ElementInfo): SavedElement {
  const optional = {
    type: el.type, id: el.id, nameAttribute: el.name, testId: el.dataTestId, href: stableAddress(el.node, 'href'),
    submits: isSubmitButton(el) && closestForm(el) !== undefined,
  };
  return { name, included, locator, tag: el.tag, ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value)) };
}

/** Finds the elements of the earlier version again, the surest signs first. */
function matchPrevious(drafts: Draft[], saved: SavedElement[]): Map<Draft, SavedElement> {
  const found = new Map<Draft, SavedElement>();
  const rest = new Set(saved);

  // A table that has just one row now still gets a locator with the row as a parameter
  drafts.forEach((draft) => {
    if (draft.locator.row) return;
    const rows = [rowOf(draft.el), ...cardsOf(draft.el)].filter((row) => row !== undefined);
    const row = rows.find(({ role, selector }) => saved.some(({ locator }) =>
      locator.row && locator.row.role === role && locator.row.selector === selector && isSameTarget(locator, draft.locator)
    ));
    const described = row && describeOneOf([row]);
    if (described) draft.locator = { ...draft.locator, scope: undefined, nth: undefined, row: described };
  });

  const matchBy = (getKey: (locator: Locator, el: SavedElement, name: string) => unknown) => {
    const group = <T>(items: Iterable<T>, describe: (item: T) => unknown) => {
      const groups = new Map<string, T[]>();
      for (const item of items) {
        const key = describe(item);
        if (key) groups.set(JSON.stringify(key), [...(groups.get(JSON.stringify(key)) ?? []), item]);
      }
      return groups;
    };
    const savedGroups = group(rest, (el) => getKey(el.locator, el, el.name));
    const draftGroups = group(drafts.filter((draft) => !found.has(draft)), (draft) =>
      getKey(draft.locator, describeSaved('', true, draft.locator, draft.el), draft.name + (draft.locator.row ? 'InRow' : ''))
    );
    draftGroups.forEach((matches, key) => {
      const candidates = savedGroups.get(key);
      // Several equal elements cannot be told apart by this sign
      if (matches.length !== 1 || candidates?.length !== 1 || !matches[0].locator.row !== !candidates[0].locator.row) return;
      found.set(matches[0], candidates[0]);
      rest.delete(candidates[0]);
    });
  };

  const target = ({ method, role, value, row, frames }: Locator) => [method, role, value, row?.role ?? row?.selector, frames ?? []];
  matchBy((locator) => [...target(locator), locator.scope, locator.nth, locator.within]);
  matchBy((_, { testId, tag }) => testId && [testId, tag]);
  matchBy((_, { id, tag }) => id && [id, tag]);
  matchBy((locator) => target(locator));
  matchBy((_, { nameAttribute, tag, type }) => nameAttribute && [nameAttribute, tag, type]);
  matchBy((_, { href }) => href && href !== '#' && [href]);
  matchBy((_, { tag, type }, name) => [name, tag, type]);
  // Often there is only one button that submits, whatever its text is
  matchBy((locator, { submits }) => !locator.row && submits);
  return found;
}

function isSameTarget(a: Locator, b: Locator): boolean {
  return a.method === b.method && a.role === b.role && a.value === b.value;
}

function compare(previous: SavedPage, entries: LocatorEntry[], language: Language): Changes {
  const included = entries.filter((entry) => entry.included);
  const known = new Set(entries.map((entry) => entry.previous));
  const changes: Changes = { unchanged: 0, changed: [], added: [], removed: [] };
  included.forEach(({ base, locator, previous: saved }) => {
    const code = renderLocator(locator, language);
    const from = saved?.included ? renderLocator(saved.locator, language) : undefined;
    if (from === undefined) changes.added.push({ name: base, code });
    else if (from !== code) changes.changed.push({ name: base, from, to: code });
    else changes.unchanged++;
  });
  changes.removed = previous.elements
    .filter((el) => el.included && !known.has(el))
    .map(({ name, locator }) => ({ name, code: renderLocator(locator, language) }));
  return changes;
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

// Role of a control without a role attribute that is found by its label. Buttons and links are handled earlier.
function getNativeRole({ node, tag, type }: ElementInfo, all: boolean): string | undefined {
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return getAttr(node, 'multiple') !== undefined || Number(getAttr(node, 'size')) > 1 ? 'listbox' : 'combobox';
  if (tag !== 'input') return undefined;
  if (getAttr(node, 'list') !== undefined) return 'combobox';
  switch (type) {
    case undefined: case 'text': case 'email': case 'tel': case 'url': return 'textbox';
    case 'checkbox': case 'radio': return type;
    case 'number': return 'spinbutton';
    case 'range': return 'slider';
    case 'search': return 'searchbox';
    // Playwright gives these a role that the user would not expect
    default: return all ? 'textbox' : undefined;
  }
}

// What the user would call the element, used to filter the list and in names
function getKind(el: ElementInfo): string {
  if (el.role === 'tab' || el.role === 'switch') return el.role;
  if (el.role?.startsWith('menuitem')) return 'menu item';
  if (el.role === 'checkbox' || el.type === 'checkbox') return 'checkbox';
  if (el.role === 'radio' || el.type === 'radio') return 'radio';
  if (el.role === 'button' || el.role === 'link') return el.role;
  return el.tag === 'select' || el.role === 'combobox' ? 'select' : 'input';
}

function getElementName(el: ElementInfo, idx: number, naming: StyleSettings['naming']): string {
  // The first attribute that yields a usable identifier wins, preferably one that does not start with a number
  const name = el.type === 'radio' && el.name && el.value ? `${el.name} ${el.value}` : el.name;
  // The text of a select box is its value
  const text = el.role === 'combobox' ? undefined : el.text.slice(0, 25);
  const host = shadowRootOf(el.node)?.parentNode as Element | undefined;
  const testId = el.style.testIdAttribute ?? DEFAULT_TEST_ID;
  const sources = host
    // Ids in a web component are the same in all of its instances
    ? [el.dataTestId, getAttr(host, testId), stableId(host), getStableAttr(host, 'name'), el.label?.name, text, el.placeholder, name, el.id]
    : [el.dataTestId, el.id, name, el.placeholder, text, el.label?.name];
  const names = sources.map((source) => camelCase(source)).filter(Boolean);
  if (names.length === 0) names.push(...[camelCase(getAttr(el.node, 'title'))].filter(Boolean));
  const base = names.find((name) => !/^_\d/.test(name)) ?? names[0] ?? `element${idx}`;
  if (naming !== 'typed') return base;
  const suffix = camelCase(getKind(el)).replace(/^./, (c) => c.toUpperCase());
  return base.toLowerCase().endsWith(suffix.toLowerCase()) ? base : base + suffix;
}

function makeUnique(name: string, usedNames: Set<string>, counters: Map<string, number>, language: Language): string {
  const base = isReserved(name, language) ? `${name}Element` : name;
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

// Picks the first candidate that matches only this element, or the preferred one if none does
function generateLocator(el: ElementInfo): { locator: Locator; matches: ElementInfo[] } {
  const options = getOptions(el);
  const unique = options.find(({ matches }) => matches.length === 1);
  if (unique) return unique;
  if (options.length === 0 || isUnnamedControl(el)) {
    return { locator: { method: 'locator', value: buildCssPath(el.node, el.index, el.root) }, matches: [el] };
  }
  return options[0];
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

function getRowRole(el: Element): 'row' | 'listitem' | 'article' | undefined {
  const role = getAttr(el, 'role') ?? { tr: 'row', li: 'listitem', article: 'article' }[el.tagName];
  return role === 'row' || role === 'listitem' || role === 'article' ? role : undefined;
}

// Class names that usually stand for one of several equal parts, e.g. "product-card"
const CARD_CLASS = /^(?!.*(?:\d|__))(?:[a-z]+[-_])*(?:card|item|row|product|tile|entry|result|post|panel|box)$/i;

// CSS selectors that may find an element together with others of its kind
function getCardSelectors(el: Element, testIdAttribute = DEFAULT_TEST_ID): string[] {
  const testId = getAttr(el, testIdAttribute);
  const classes = (getAttr(el, 'class') ?? '').split(/\s+/).filter((name) => CARD_CLASS.test(name));
  return [...(testId ? [`[${testIdAttribute}=${cssString(testId)}]`] : []), ...classes.map((name) => `.${name}`)];
}

// One of several equal parts of the page around an element
interface Row {
  node: Element;
  role?: 'row' | 'listitem' | 'article';
  selector?: string;
}

// The only table row, list item or article around an element
function rowOf({ node }: ElementInfo): Row | undefined {
  const rows = [...ancestors(node)].filter(getRowRole);
  return rows.length === 1 ? { node: rows[0], role: getRowRole(rows[0]) } : undefined;
}

// Parts around the element, such as cards, for which the page has no role
function* cardsOf(el: ElementInfo): Generator<Row> {
  for (const node of ancestors(el.node)) {
    if (node === el.root) return;
    for (const selector of getCardSelectors(node, el.style.testIdAttribute)) yield { node, selector };
  }
}

/**
 * Finds the matches that are in rows or cards like the element, if each of them has its own, and a text that tells
 * one of the rows apart from the others.
 */
function findInRows(el: ElementInfo, matches: ElementInfo[]): { members: ElementInfo[]; row?: Locator['row'] } {
  // The menus of the rows can be closed, but then they are all closed
  if (el.hidden && matches.some((match) => !match.hidden)) return { members: [] };
  // Rows with aria-hidden have no role
  const row = el.roleHidden && !el.hidden ? undefined : rowOf(el);
  let members: ElementInfo[] = [];
  if (row) {
    members = matches.filter((match) => rowOf(match)?.role === row.role);
    const rows = members.map((member) => rowOf(member)!);
    const described = describeRow(rows);
    if (described) return { members, row: described };
    if (new Set(rows.map(({ node }) => node)).size !== rows.length) members = [];
  }
  for (const { selector } of cardsOf(el)) {
    const cards = matches.flatMap((member) => {
      const around = [...cardsOf(member)].filter((card) => card.selector === selector);
      return around.length === 1 ? [{ member, card: around[0] }] : [];
    });
    const inCards = cards.map(({ member }) => member);
    if (cards.length < 2 || !inCards.includes(el)) continue;
    const described = describeRow(cards.map(({ card }) => card));
    if (described) return { members: inCards, row: described };
    if (members.length < 2) members = inCards;
  }
  return { members: members.length > 1 ? members : [] };
}

// Finds a text that is in only one of the rows, or undefined if they are not different rows or have the same texts
function describeRow(rows: Row[]): Locator['row'] {
  if (rows.length < 2 || new Set(rows.map(({ node }) => node)).size !== rows.length) return undefined;
  return describeOneOf(rows);
}

function describeOneOf(rows: Row[]): Locator['row'] {
  const texts = rows.map(({ node }) => getText(node).toLowerCase());
  for (const [i, { node, role, selector }] of rows.entries()) {
    const text = [...walk(node)]
      .filter((child) => child.nodeName === '#text')
      .map((child) => getText(child))
      .find((value) => value && !texts.some((other, j) => j !== i && other.includes(value.toLowerCase())));
    if (text) return role ? { role, text } : { selector: selector!, text };
  }
  return undefined;
}

// Looks for the closest ancestor that is easy to locate and in which a candidate matches only this element
function findScope(el: ElementInfo): Locator | undefined {
  const isOnly = (kind: string, value: string) => el.index.get(kind)?.values.get(value)?.length === 1;
  const options = getOptions(el, true);

  for (const ancestor of ancestors(el.node)) {
    const id = stableId(ancestor);
    const testIdAttribute = el.style.testIdAttribute ?? DEFAULT_TEST_ID;
    const testId = getAttr(ancestor, testIdAttribute);
    let scope: string | undefined;
    if (testId && isOnly('getByTestId:', testId)) scope = `[${testIdAttribute}=${cssString(testId)}]`;
    else if (id && isOnly('locator:', idSelector(id))) scope = idSelector(id);
    else scope = getLandmarkSelectors(ancestor).find((selector) => isOnly('landmark', selector));
    if (!scope) continue;

    const found = options.find(({ matches }) =>
      matches.every((match) => match === el || !contains(ancestor, match.node))
    );
    if (found) return { ...found.locator, scope };
  }
  return undefined;
}

// Playwright finds the elements outside of shadow roots first, and then those in each of them
function inSearchOrder(matches: ElementInfo[]): ElementInfo[] {
  // Positions of the hosts around an element, from the outside in
  const hostsOf = ({ node }: ElementInfo) => {
    const hosts: number[] = [];
    for (let root = shadowRootOf(node); root; root = shadowRootOf(root.parentNode!)) hosts.unshift(positions.get(root.parentNode!)![0]);
    return hosts;
  };
  const described = matches.map((match) => ({ match, hosts: hostsOf(match) }));
  return described.sort((a, b) => {
    const depth = a.hosts.findIndex((host, i) => host !== b.hosts[i]);
    if (depth >= 0) return depth < b.hosts.length ? a.hosts[depth] - b.hosts[depth] : 1;
    return a.hosts.length < b.hosts.length ? -1 : positions.get(a.match.node)![0] - positions.get(b.match.node)![0];
  }).map(({ match }) => match);
}

// Buttons and links, usually with just an icon, that offer nothing better than CSS
function isUnnamedControl(el: ElementInfo): boolean {
  return (el.role === 'button' || el.role === 'link')
    && !(el.dataTestId || el.label || el.text || el.placeholder || el.id || el.name);
}

// Position of an element below the closest ancestor with a unique id, or else below the root of the class or the body
function buildCssPath(el: Element, index: LocatorIndex, root?: Element): string {
  const path: string[] = [];
  let node = el;
  while (node !== root && node.tagName !== 'body') {
    const id = stableId(node);
    if (id && index.get('locator:')?.values.get(idSelector(id))?.length === 1) {
      path.unshift(idSelector(id));
      return path.join(' > ');
    }
    // Elements of a shadow root are counted without the other content of its host
    const parent = node.parentNode as Element;
    const sameTag = parent.childNodes.filter((child) => child.nodeName === node.nodeName);
    const position = sameTag.length > 1 ? `:nth-of-type(${sameTag.indexOf(node) + 1})` : '';
    path.unshift(node.tagName.replace(/[^\w-]/g, '\\$&') + position);
    node = parentElement(node)!;
  }
  return [root ? ':scope' : 'body', ...path].join(' > ');
}

function idSelector(id: string): string {
  return /^[a-zA-Z_][\w-]*$/.test(id) ? `#${id}` : `[id=${cssString(id)}]`;
}

// Possible locators in order of preference; the least reliable ones only if nothing else fits, unless "all" is set
function getCandidates(el: ElementInfo, all = false): Candidate[] {
  const candidates: Candidate[] = [];
  const add = (locator: Locator, indexedValue = locator.value) =>
    candidates.push({ kind: `${locator.method}:${locator.role ?? ''}`, indexedValue, locator });

  // 1. Try the test id first
  if (el.dataTestId) {
    add({ method: 'getByTestId', value: el.dataTestId });
  }

  // 2. Try labels
  if (el.label?.text) {
    add({ method: 'getByLabel', value: el.label.text }, el.label.fullText);
  }

  // 3. Try semantic roles
  const role = el.role ?? getNativeRole(el, all);
  let accessibleName = el.label?.name ?? (NAMED_ROLES.has(role ?? '') ? el.text : '');
  // Fields without a label get a name from these, so they can match the locator of another one
  if (all && !accessibleName) accessibleName = getAttr(el.node, 'title')?.trim() || el.placeholder?.trim() || '';
  // Controls with aria-hidden are displayed, but have no role
  if (role && accessibleName && (el.hidden || !el.roleHidden)) {
    add({ method: 'getByRole', role, value: accessibleName });
  }

  // 4. Try placeholder
  if (el.placeholder) {
    add({ method: 'getByPlaceholder', value: el.placeholder });
  }

  // 5. Try text content
  if ((all || candidates.length === 0) && el.ownText) {
    add({ method: 'getByText', value: el.ownText });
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
  const href = el.tag === 'a' && stableAddress(el.node, 'href');
  if ((all || candidates.length === 0) && href) {
    add({ method: 'locator', value: `a[href=${cssString(href)}]` });
  }

  if ((all || candidates.length === 0) && (el.type || el.tag === 'input')) {
    add({ method: 'locator', value: el.type ? `${el.tag}[type=${cssString(el.type)}]` : 'input:not([type])' });
  }

  const { prefer } = el.style;
  if (prefer?.length) {
    const rank = ({ locator }: Candidate) => (prefer.indexOf(getStrategy(locator)) + 1) || prefer.length + 1;
    candidates.sort((a, b) => rank(a) - rank(b));
  }
  return candidates;
}

function getStrategy({ method }: Locator): Strategy {
  return method === 'locator' ? 'css' : (method.replace('getBy', '').replace(/^./, (c) => c.toLowerCase()) as Strategy);
}

