import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parse, serialize } from 'parse5';
import { devices, type BrowserContextOptions, type Frame, type Page } from 'playwright';
import type { LoadedPage, LoadSettings } from '../shared/types.js';
import { BrowserUnavailableError, launchBrowser } from './browser.js';
import { isElement, walkWithTemplates } from './dom.js';
import { fetchHtml, isPublicAddress, isPublicOrLoopback, MAX_RESPONSE_BYTES, parseUrl, type AddressCheck } from './fetch-html.js';
import { startFilteringProxy, type FilteringProxy } from './filtering-proxy.js';
import { BLOCK_ATTRIBUTE, hasParts, PART_ATTRIBUTE, STATE_ATTRIBUTE } from './generator.js';

const NAVIGATION_TIMEOUT_MS = 30_000;
// Pages that never stop loading or changing are read as they are after this time
const SETTLE_TIMEOUT_MS = 5_000;
const QUIET_MS = 500;
const MAX_PAGE_CHANGES = 5;
const ACTION_TIMEOUT_MS = 10_000;
// Longer values, such as embedded images, are of no use for locators
const MAX_ATTRIBUTE_LENGTH = 2_000;
const FRAME_ATTRIBUTE = 'data-pog-frame';

export interface LoadOptions extends LoadSettings {
  // Folder that the path of the saved login is relative to
  baseDir?: string;
  // Selectors of the parts of the page that the generator needs to know
  parts?: string[];
}

export function getAddressCheck({ allowLocal, allowInternal }: LoadSettings): AddressCheck {
  if (allowInternal) return () => true;
  return allowLocal ? isPublicOrLoopback : isPublicAddress;
}

/** Loads a page for the generator: rendered in Chromium, or just its HTML if Chromium is not installed. */
export async function loadPage(url: string, options: LoadOptions = {}): Promise<LoadedPage> {
  const isAllowed = getAddressCheck(options);
  try {
    return await renderPage(url, isAllowed, options);
  } catch (error) {
    const { storageState, waitFor, click, parts, ignoreHTTPSErrors } = options;
    const needsBrowser = storageState || waitFor || click?.length || parts?.length || ignoreHTTPSErrors;
    if (!(error instanceof BrowserUnavailableError) || needsBrowser) throw error;
    return {
      html: await fetchHtml(url, isAllowed),
      warnings: [`${error.message} Until then, elements that the page creates with JavaScript are missing.`],
    };
  }
}

/** Opens the page in Chromium and returns its HTML after its scripts have run, with the content of its frames. */
export async function renderPage(
  url: string, isAllowed: AddressCheck = isPublicAddress, options: LoadOptions = {}
): Promise<LoadedPage> {
  return withPage(url, isAllowed, options, async (page, warnings, isRedirected) => {
    const html = await readHtml(page, options.parts);
    if (Buffer.byteLength(html) > MAX_RESPONSE_BYTES) {
      throw new Error(`Page is too large (limit: ${MAX_RESPONSE_BYTES / 1024 / 1024} MB)`);
    }
    return { html, warnings, ...(isRedirected && { isRedirected }) };
  });
}

/** HTML of the open page for the generator, which notes the state of the elements and the given parts in attributes. */
export async function readHtml(page: Page, parts: string[] = []): Promise<string> {
  await markParts(page, parts);
  return snapshot(page.mainFrame());
}

/** Notes in HTML that was not loaded from an address which parts the selectors match, if that takes a browser. */
export async function markPartsInHtml(html: string, parts: string[]): Promise<string> {
  if (parts.length === 0 || hasParts(html, parts)) return html;
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    const page = await context.newPage();
    await page.route('**/*', (route) => route.abort('aborted'));
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    await markParts(page, parts);
    return await page.evaluate(serializeDocument);
  } finally {
    await browser.close();
  }
}

async function markParts(page: Page, parts: string[]): Promise<void> {
  for (const selector of new Set(parts)) {
    try {
      await page.locator(selector).evaluateAll((elements, [attribute, value]) => {
        for (const el of elements) {
          el.setAttribute(attribute, JSON.stringify([...JSON.parse(el.getAttribute(attribute) ?? '[]'), value]));
        }
      }, [PART_ATTRIBUTE, selector]);
    } catch (error) {
      throw invalidSelector(selector, error);
    }
  }
}

function invalidSelector(selector: string, error: unknown): Error {
  const reason = error instanceof Error ? error.message : String(error);
  return new Error(/selector|parsing/i.test(reason) ? `"${selector}" is not a valid selector` : reason.split('\n')[0]);
}

/** Opens the page as the settings say, waits until it is ready and passes it on. */
export async function withPage<T>(
  url: string, isAllowed: AddressCheck, options: LoadOptions, use: (page: Page, warnings: string[], isRedirected: boolean) => Promise<T>
): Promise<T> {
  const target = parseUrl(url, undefined, isAllowed);
  const contextOptions = await getContextOptions(options, target);
  const proxy = await startFilteringProxy(isAllowed, process.env.PAGE_OBJECTS_PROXY);
  try {
    const browser = await launchBrowser({
      // Without the bypass rule, Chromium would connect to localhost directly
      proxy: { server: proxy.url, bypass: '<-loopback>' },
      args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
    try {
      const context = await browser.newContext(contextOptions);
      const page = await context.newPage();
      await open(page, target, proxy);
      await prepare(page, options);
      const warnings: string[] = [];
      const { origin, pathname } = new URL(page.url());
      const isSamePath = pathname.replace(/\/$/, '') === target.pathname.replace(/\/$/, '');
      const isRedirected = origin !== 'null' && (origin !== target.origin || !isSamePath);
      if (isRedirected) {
        warnings.push(
          `The page redirected to ${origin}${pathname}. ${options.storageState ? 'If you see a login page, your saved login has expired: log in again.' : 'If the page needs a login, use a saved login.'}`
        );
      }
      return await use(page, warnings, isRedirected);
    } finally {
      await browser.close();
    }
  } finally {
    proxy.close();
  }
}

/** Settings of the browser for a page. They are the same when the page is opened for a login. */
export async function getContextOptions(
  { device, viewport, ignoreHTTPSErrors, storageState, baseDir = '.' }: LoadOptions, target: URL
): Promise<BrowserContextOptions> {
  if (device && !devices[device]) {
    throw new Error(`Playwright does not know the device "${device}". Examples: iPhone 15, Pixel 7, iPad Mini`);
  }
  const [width, height] = viewport?.split('x').map(Number) ?? [];
  const { PAGE_OBJECTS_HTTP_USER: username, PAGE_OBJECTS_HTTP_PASSWORD: password = '' } = process.env;
  return {
    ...(device && devices[device]),
    ...(viewport && { viewport: { width, height } }),
    ...(ignoreHTTPSErrors && { ignoreHTTPSErrors }),
    ...(username && { httpCredentials: { username, password, origin: target.origin } }),
    ...(storageState && { storageState: await readLogin(path.resolve(baseDir, storageState), storageState) }),
  };
}

// The messages must not contain anything from the file, because it holds session cookies
async function readLogin(file: string, shownPath: string): Promise<Exclude<BrowserContextOptions['storageState'], string>> {
  let content: string;
  try {
    content = await readFile(file, 'utf8');
  } catch {
    throw new Error(`There is no saved login in ${shownPath}. Log in again to create it.`);
  }
  try {
    const { cookies, origins } = JSON.parse(content);
    if (Array.isArray(cookies) && Array.isArray(origins)) return { cookies, origins };
  } catch {
    // Same message as for other content
  }
  throw new Error(`${shownPath} is not a saved login (Playwright storageState).`);
}

// Waits for the element and opens the dialog that the user asked for
async function prepare(page: Page, { waitFor, click = [] }: LoadOptions): Promise<void> {
  if (waitFor) {
    try {
      await page.locator(waitFor).first().waitFor({ timeout: NAVIGATION_TIMEOUT_MS });
    } catch (error) {
      if (!isTimeout(error)) throw invalidSelector(waitFor, error);
      throw new Error(`"${waitFor}" did not appear on the page within ${NAVIGATION_TIMEOUT_MS / 1000} seconds`);
    }
  }
  await settle(page);
  for (const selector of click) {
    try {
      await page.locator(selector).first().click({ timeout: ACTION_TIMEOUT_MS });
    } catch (error) {
      if (!isTimeout(error)) throw invalidSelector(selector, error);
      throw new Error(`Could not click on "${selector}": it did not appear or something covers it`);
    }
    await settle(page);
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.message.includes('Timeout');
}

async function open(page: Page, target: URL, proxy: FilteringProxy): Promise<void> {
  let response;
  try {
    response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = proxy.getLastError();
    if (reason && /ERR_(EMPTY_RESPONSE|TUNNEL|PROXY|CONNECTION)/.test(message)) {
      throw new Error(reason.message || `Could not connect to ${target.host}`);
    }
    if (message.includes('ERR_CERT_')) {
      throw new Error(`The browser does not trust the certificate of ${target.host}. If you do, allow untrusted certificates.`);
    }
    if (message.includes('Timeout')) {
      throw new Error(`The page did not open within ${NAVIGATION_TIMEOUT_MS / 1000} seconds. It may be slow or unreachable.`);
    }
    throw new Error(`Could not open the page: ${message.split('\n')[0].replace(/^page\.goto: /, '')}`);
  }
  if (response && !response.ok()) {
    const hint = [401, 403].includes(response.status()) ? '. If the page needs a login, use a saved login.' : '';
    throw new Error(`HTTP ${response.status()}: ${response.statusText()}${hint}`);
  }
}

// Waits until the scripts of the page have finished building it
async function settle(page: Page): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await page.waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});
    try {
      return await waitUntilQuiet(page);
    } catch (error) {
      // The page went on to another one by itself, for example after a login
      if (attempt === MAX_PAGE_CHANGES || !(error instanceof Error && error.message.includes('context was destroyed'))) throw error;
    }
  }
}

function waitUntilQuiet(page: Page): Promise<void> {
  return page.evaluate(
    ([quiet, limit]) => new Promise<void>((resolve) => {
      let timer = setTimeout(resolve, quiet);
      new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(resolve, quiet);
      }).observe(document, { childList: true, subtree: true, attributes: true });
      setTimeout(resolve, limit);
    }),
    [QUIET_MS, SETTLE_TIMEOUT_MS]
  );
}

// HTML of the frame, with the content of each child frame in the srcdoc attribute of its iframe
async function snapshot(frame: Frame): Promise<string> {
  await frame.evaluate(markStates, [STATE_ATTRIBUTE, BLOCK_ATTRIBUTE] as const);

  const children: string[] = [];
  for (const child of frame.childFrames()) {
    try {
      const element = await child.frameElement();
      const html = await snapshot(child);
      await element.evaluate((el, [name, value]) => (el as Element).setAttribute(name, value), [FRAME_ATTRIBUTE, String(children.length)]);
      children.push(html);
    } catch {
      // The frame was removed or did not load, so it has no elements to locate
    }
  }

  const document = parse(await frame.evaluate(serializeDocument));
  for (const node of walkWithTemplates(document)) {
    if (!isElement(node)) continue;
    if (node.tagName === 'script' || node.tagName === 'style') node.childNodes = [];
    const position = node.attrs.find((attr) => attr.name === FRAME_ATTRIBUTE)?.value;
    // A link without an address would not be a link
    node.attrs.forEach((attr) => {
      if (attr.name === 'href' && (attr.value.length > MAX_ATTRIBUTE_LENGTH || attr.value.startsWith('data:'))) attr.value = '';
    });
    node.attrs = node.attrs.filter(({ name, value }) => value.length <= MAX_ATTRIBUTE_LENGTH && !value.startsWith('data:') && !(name === 'd' && node.tagName === 'path'));
    if (position === undefined) continue;
    node.attrs = node.attrs.filter((attr) => attr.name !== FRAME_ATTRIBUTE && attr.name !== 'srcdoc');
    node.attrs.push({ name: 'srcdoc', value: children[Number(position)] });
  }
  return serialize(document);
}

// Runs in the page. Like page.content(), but with the open shadow roots, which locators search as well.
function serializeDocument(): string {
  const shadowRoots: ShadowRoot[] = [];
  const scopes: (Document | ShadowRoot)[] = [document];
  for (const scope of scopes) {
    for (const { shadowRoot } of scope.querySelectorAll('*')) {
      if (shadowRoot?.mode !== 'open') continue;
      shadowRoots.push(shadowRoot);
      scopes.push(shadowRoot);
    }
  }
  const root = document.documentElement;
  const [start] = (root.cloneNode(false) as Element).outerHTML.split('</');
  const content = (root as Element & { getHTML(options: object): string }).getHTML({ shadowRoots });
  return `${document.doctype ? '<!DOCTYPE html>' : ''}${start}${content}</html>`;
}

// Runs in the page. Stylesheets are not part of the HTML, so this keeps what they and the layout do to the elements.
// It must not contain named functions, because tsx adds a helper to them that the page does not have.
function markStates([attribute, blockAttribute]: readonly [string, string]): void {
  const scopes: (Element | ShadowRoot)[] = document.body ? [document.body] : [];
  const controls: Element[] = [];
  for (const scope of scopes) {
    for (const el of scope.querySelectorAll('*')) {
      if (el.shadowRoot) scopes.push(el.shadowRoot);
      if (['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'BR', 'OPTION', 'OPTGROUP', 'SLOT'].includes(el.tagName) || el.closest('svg')) continue;
      // Elements with "display: contents" have no box, but their content is displayed
      const { display, opacity, pointerEvents } = getComputedStyle(el);
      if (display === 'contents') continue;
      // Spaces around such elements are part of the name of a button
      if (display !== 'inline' && el.parentElement?.closest('a, button, [role]')) el.setAttribute(blockAttribute, '');
      const isDecoration = (opacity === '0' || pointerEvents === 'none') && el.getAttribute('aria-hidden') === 'true';
      if (isDecoration || !el.checkVisibility({ visibilityProperty: true })) {
        if (!el.parentElement?.closest(`[${attribute}="hidden"]`)) el.setAttribute(attribute, 'hidden');
      } else if (el.matches('a, button, input, select, textarea, [role]')) {
        controls.push(el);
      }
    }
  }
  for (const el of controls) {
    let hit: Element | null = null;
    // Scrolling is slow on large pages, so it comes second
    for (const scroll of [false, true]) {
      if (scroll) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const { left, top, width, height } = el.getBoundingClientRect();
      const [x, y] = [left + width / 2, top + height / 2];
      hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot) {
        const inner: Element | null = hit.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      // Upwards in the tree as it is displayed, through slots and shadow roots
      while (hit && hit !== el) {
        hit = hit.assignedSlot ?? hit.parentElement ?? ((hit.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
      }
      if (hit) break;
    }
    if (!hit) el.setAttribute(attribute, 'covered');
  }
}
