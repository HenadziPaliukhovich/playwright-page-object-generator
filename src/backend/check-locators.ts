import { parse, serialize } from 'parse5';
import { chromium, type Browser, type FrameLocator, type LaunchOptions, type Locator as PlaywrightLocator, type Page } from 'playwright';
import type { GeneratedLocator, Locator, LocatorCheck } from '../shared/types.js';
import { getAttr, isElement, STATE_ATTRIBUTE, walk } from './generator.js';

const LAUNCH_TIMEOUT_MS = 10_000;
const CHECK_TIMEOUT_MS = 15_000;

export class BrowserUnavailableError extends Error {}

/** Counts the elements that each locator matches when the HTML is opened in Chromium, without scripts or network. */
export async function checkLocators(html: string, locators: GeneratedLocator[]): Promise<LocatorCheck[]> {
  const browser = await launchBrowser();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Checking took longer than ${CHECK_TIMEOUT_MS / 1000} seconds. Try a smaller HTML snippet.`)),
      CHECK_TIMEOUT_MS
    );
  });

  try {
    return await Promise.race([countMatches(browser, html, locators), timeout]);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

export async function launchBrowser(options: LaunchOptions = {}): Promise<Browser> {
  try {
    return await chromium.launch({ timeout: LAUNCH_TIMEOUT_MS, ...options });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Executable doesn't exist")) {
      throw new BrowserUnavailableError(
        'Chromium is not installed. Run "npx playwright install chromium" in the project folder and try again.'
      );
    }
    if (message.includes('missing dependencies')) {
      throw new BrowserUnavailableError(
        'Chromium needs additional system libraries. Run "npx playwright install --with-deps chromium" in the project folder and try again.'
      );
    }
    throw error;
  }
}

async function countMatches(browser: Browser, html: string, locators: GeneratedLocator[]): Promise<LocatorCheck[]> {
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
  const page = await context.newPage();
  await page.route('**/*', (route) => route.abort('aborted'));
  await page.setContent(prepareHtml(html), { waitUntil: 'load' });

  return Promise.all(
    locators.map(async ({ name, code, locator, hidden }) => ({
      name,
      code,
      count: await toPlaywright(page, locator, hidden).count(),
      ...(hidden && { hidden }),
    }))
  );
}

// Disabling JavaScript would turn on redirects and <noscript> content that the page with scripts does not have
function prepareHtml(html: string): string {
  const document = parse(html);
  for (const node of walk(document)) {
    if (!isElement(node)) continue;
    if (node.tagName === 'noscript') node.childNodes = [];
    // The stylesheets that hide these elements are not loaded here
    if (getAttr(node, STATE_ATTRIBUTE) === 'hidden') node.attrs.push({ name: 'hidden', value: '' });
    const frame = node.tagName === 'iframe' && node.attrs.find((attr) => attr.name === 'srcdoc');
    if (frame) frame.value = prepareHtml(frame.value);
    if (node.tagName === 'meta') node.attrs = node.attrs.filter((attr) => attr.name !== 'http-equiv');
  }
  return serialize(document);
}

function toPlaywright(
  page: Page, { method, value, role, exact, nth, frames = [], scope, row }: Locator, includeHidden?: boolean
): PlaywrightLocator {
  let root: Page | FrameLocator | PlaywrightLocator = page;
  for (const frame of frames) root = root.frameLocator(frame);
  if (scope) root = root.locator(scope);
  if (row) root = root.getByRole(row.role, { includeHidden }).filter({ hasText: row.text });

  let locator: PlaywrightLocator;
  if (method === 'getByRole') {
    locator = root.getByRole(role as Parameters<Page['getByRole']>[0], { name: value, exact, includeHidden });
  } else if (method === 'getByTestId' || method === 'locator') {
    locator = root[method](value);
  } else {
    locator = root[method](value, { exact });
  }
  return nth === undefined ? locator : locator.nth(nth);
}
