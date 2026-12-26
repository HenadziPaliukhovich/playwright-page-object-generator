import { parse, serialize } from 'parse5';
import type { Browser, FrameLocator, Locator as PlaywrightLocator, Page } from 'playwright';
import type { GeneratedLocator, Locator, LocatorCheck } from '../shared/types.js';
import { launchBrowser } from './browser.js';
import { cssString } from './code.js';
import { getAttr, isElement, walkWithTemplates } from './dom.js';
import { DEFAULT_TEST_ID, STATE_ATTRIBUTE } from './generator.js';

const CHECK_TIMEOUT_MS = 15_000;
// Finding elements by role takes longer the more of them the page has
const CHECK_TIMEOUT_PER_LOCATOR_MS = 50;

/** Counts the elements that each locator matches when the HTML is opened in Chromium, without scripts or network. */
export async function checkLocators(
  html: string, locators: GeneratedLocator[], testIdAttribute = DEFAULT_TEST_ID
): Promise<LocatorCheck[]> {
  const browser = await launchBrowser();
  let timer: NodeJS.Timeout | undefined;
  const limit = CHECK_TIMEOUT_MS + CHECK_TIMEOUT_PER_LOCATOR_MS * locators.length;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Checking took longer than ${Math.round(limit / 1000)} seconds. Leave out elements that you do not need.`)),
      limit
    );
  });

  try {
    return await Promise.race([countMatches(browser, html, locators, testIdAttribute), timeout]);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

async function countMatches(
  browser: Browser, html: string, locators: GeneratedLocator[], testIdAttribute: string
): Promise<LocatorCheck[]> {
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
  const page = await context.newPage();
  await page.route('**/*', (route) => route.abort('aborted'));
  await page.setContent(prepareHtml(html), { waitUntil: 'load' });

  return Promise.all(
    locators.map(async ({ name, code, locator, hidden }) => ({
      name,
      code,
      count: await toPlaywright(page, locator, testIdAttribute, hidden).count(),
      ...(hidden && { hidden }),
    }))
  );
}

// Disabling JavaScript would turn on redirects and <noscript> content that the page with scripts does not have
function prepareHtml(html: string): string {
  const document = parse(html);
  for (const node of walkWithTemplates(document)) {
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
  page: Page, { method, value, role, exact, nth, within, frames = [], scope, row }: Locator, testIdAttribute: string,
  includeHidden?: boolean
): PlaywrightLocator {
  let root: Page | FrameLocator | PlaywrightLocator = within ? page.locator(within) : page;
  for (const frame of frames) root = root.frameLocator(frame);
  if (scope) root = root.locator(scope);
  if (row) {
    const rows: PlaywrightLocator = row.role ? root.getByRole(row.role, { includeHidden }) : root.locator(row.selector);
    root = rows.filter({ hasText: row.text });
  }

  let locator: PlaywrightLocator;
  if (method === 'getByRole') {
    locator = root.getByRole(role as Parameters<Page['getByRole']>[0], { name: value, exact, includeHidden });
  } else if (method === 'getByTestId') {
    // The attribute of getByTestId is a global setting of Playwright, but every class can have its own
    locator = root.locator(`[${testIdAttribute}=${cssString(value)}]`);
  } else if (method === 'locator') {
    locator = root.locator(value);
  } else {
    locator = root[method](value, { exact });
  }
  return nth === undefined ? locator : locator.nth(nth);
}
