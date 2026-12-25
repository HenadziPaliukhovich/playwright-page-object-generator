import { parse, serialize } from 'parse5';
import type { Frame, Page } from 'playwright';
import type { LoadedPage } from '../shared/types.js';
import { BrowserUnavailableError, launchBrowser } from './check-locators.js';
import { fetchHtml, isPublicAddress, isPublicOrLoopback, MAX_RESPONSE_BYTES, parseUrl, type AddressCheck } from './fetch-html.js';
import { startFilteringProxy, type FilteringProxy } from './filtering-proxy.js';
import { isElement, STATE_ATTRIBUTE, walk } from './generator.js';

const NAVIGATION_TIMEOUT_MS = 15_000;
// Pages that never stop loading or changing are read as they are after this time
const SETTLE_TIMEOUT_MS = 5_000;
const QUIET_MS = 500;
const FRAME_ATTRIBUTE = 'data-pog-frame';

/** Loads a page for the generator: rendered in Chromium, or just its HTML if Chromium is not installed. */
export async function loadPage(url: string, allowLocal = false): Promise<LoadedPage> {
  const isAllowed = allowLocal ? isPublicOrLoopback : isPublicAddress;
  try {
    return await renderPage(url, isAllowed);
  } catch (error) {
    if (!(error instanceof BrowserUnavailableError)) throw error;
    return {
      html: await fetchHtml(url, isAllowed),
      warnings: [`${error.message} Until then, elements that the page creates with JavaScript are missing.`],
    };
  }
}

/** Opens the page in Chromium and returns its HTML after its scripts have run, with the content of its frames. */
export async function renderPage(url: string, isAllowed: AddressCheck = isPublicAddress): Promise<LoadedPage> {
  const target = parseUrl(url, undefined, isAllowed);
  const proxy = await startFilteringProxy(isAllowed);
  try {
    const browser = await launchBrowser({
      // Without the bypass rule, Chromium would connect to localhost directly
      proxy: { server: proxy.url, bypass: '<-loopback>' },
      args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
    try {
      const page = await browser.newPage();
      await open(page, target, proxy);
      await settle(page);
      const html = await snapshot(page.mainFrame());
      if (Buffer.byteLength(html) > MAX_RESPONSE_BYTES) {
        throw new Error(`Page is too large (limit: ${MAX_RESPONSE_BYTES / 1024 / 1024} MB)`);
      }
      const hasShadowDom = await page.evaluate(() => [...document.querySelectorAll('*')].some((el) => el.shadowRoot?.querySelector('a, button, input, select, textarea')));
      return {
        html,
        warnings: hasShadowDom ? ['The page has controls in shadow DOM (web components). They are not included: add their locators by hand.'] : [],
      };
    } finally {
      await browser.close();
    }
  } finally {
    proxy.close();
  }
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
    if (message.includes('Timeout')) {
      throw new Error(`The page did not open within ${NAVIGATION_TIMEOUT_MS / 1000} seconds. It may be slow or unreachable.`);
    }
    throw new Error(`Could not open the page: ${message.split('\n')[0].replace(/^page\.goto: /, '')}`);
  }
  if (response && !response.ok()) {
    throw new Error(`HTTP ${response.status()}: ${response.statusText()}`);
  }
}

// Waits until the scripts of the page have finished building it
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});
  await page.evaluate(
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
  await frame.evaluate(markStates, STATE_ATTRIBUTE);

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

  const document = parse(await frame.content());
  for (const node of walk(document)) {
    if (!isElement(node)) continue;
    if (node.tagName === 'script' || node.tagName === 'style') node.childNodes = [];
    const position = node.attrs.find((attr) => attr.name === FRAME_ATTRIBUTE)?.value;
    if (position === undefined) continue;
    node.attrs = node.attrs.filter((attr) => attr.name !== FRAME_ATTRIBUTE && attr.name !== 'srcdoc');
    node.attrs.push({ name: 'srcdoc', value: children[Number(position)] });
  }
  return serialize(document);
}

// Runs in the page. Stylesheets are not part of the HTML, so this keeps what they and the layout do to the elements.
// It must not contain named functions, because tsx adds a helper to them that the page does not have.
function markStates(attribute: string): void {
  for (const el of document.body?.querySelectorAll('*') ?? []) {
    if (['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'BR', 'OPTION', 'OPTGROUP'].includes(el.tagName) || el.closest('svg')) continue;
    // Elements with "display: contents" have no box, but their content is displayed
    if (getComputedStyle(el).display === 'contents') continue;
    if (!el.checkVisibility({ visibilityProperty: true })) {
      if (!el.parentElement?.closest(`[${attribute}="hidden"]`)) el.setAttribute(attribute, 'hidden');
    } else if (el.matches('a, button, input, select, textarea, [role]')) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const { left, top, width, height } = el.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      if (!hit || !(el === hit || el.contains(hit))) el.setAttribute(attribute, 'covered');
    }
  }
}
