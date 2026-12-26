import type { Browser, BrowserContext, Page } from 'playwright';
import type { LoadSettings } from '../shared/types.js';
import { launchBrowser } from './browser.js';
import { parseUrl } from './fetch-html.js';
import { getContextOptions } from './render-page.js';

const NAVIGATION_TIMEOUT_MS = 30_000;

export interface Login {
  // Cookies and storage of the browser window
  read(): Promise<object>;
  close(): Promise<void>;
  // Resolves when the user closes the browser window
  closed: Promise<void>;
}

/** Opens a browser window in which the user logs in. The program sees only the cookies and the storage afterwards. */
export async function startLogin(url: string, settings: LoadSettings = {}): Promise<Login> {
  const target = parseUrl(url, undefined, () => true);
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new Error('There is no screen for a browser window here. Log in on your own computer and copy the saved file.');
  }
  // The user may have to go through other sites, for example of the company, so the window can open any address
  const proxy = process.env.PAGE_OBJECTS_PROXY;
  let browser: Browser | undefined;
  try {
    browser = await launchBrowser({ headless: false, ...(proxy && { proxy: toPlaywrightProxy(proxy) }) });
    const context: BrowserContext = await browser.newContext({
      ...(await getContextOptions({ ...settings, storageState: undefined }, target)),
      ...(settings.device ? {} : { viewport: null }),
    });
    const page = await context.newPage();
    await page.goto(target.href, { waitUntil: 'commit', timeout: NAVIGATION_TIMEOUT_MS });
    const opened = browser;
    const closed = new Promise<void>((resolve) => {
      opened.on('disconnected', () => resolve());
      const endWithLastPage = (opened: Page) => opened.on('close', () => context.pages().length === 0 && browser!.close().catch(() => {}));
      context.pages().forEach(endWithLastPage);
      context.on('page', endWithLastPage);
    });
    return {
      read: () => context.storageState({ indexedDB: true }),
      close: () => opened.close(),
      closed,
    };
  } catch (error) {
    await browser?.close();
    const message = error instanceof Error ? error.message.split('\n')[0].replace(/^page\.goto: /, '') : String(error);
    throw new Error(`Could not open the page for the login: ${message}`);
  }
}

function toPlaywrightProxy(value: string) {
  const { origin, username, password } = new URL(value);
  return { server: origin, username: decodeURIComponent(username), password: decodeURIComponent(password) };
}

/** File name for the login of a site, e.g. "shop.example.com". */
export function loginName(url: string): string {
  return new URL(url).host.replace(/[^\w.-]/g, '-');
}
