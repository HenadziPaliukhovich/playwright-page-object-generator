import { createRequire } from 'node:module';
import { chromium, type Browser, type LaunchOptions } from 'playwright';

// The first start after the installation can take long, for example in a container
const LAUNCH_TIMEOUT_MS = 30_000;

export class BrowserUnavailableError extends Error {}

/**
 * Starts the Chromium that belongs to this version of Playwright. PAGE_OBJECTS_BROWSER selects an installed browser
 * instead, by its Playwright channel (chrome, msedge) or path.
 */
export async function launchBrowser(options: LaunchOptions = {}): Promise<Browser> {
  const custom = process.env.PAGE_OBJECTS_BROWSER;
  const browser = custom && (/[\\/]/.test(custom) ? { executablePath: custom } : { channel: custom });
  try {
    return await chromium.launch({ timeout: LAUNCH_TIMEOUT_MS, ...browser, ...options });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (custom && /doesn't exist|is not found|Unsupported/i.test(message)) {
      throw new BrowserUnavailableError(`PAGE_OBJECTS_BROWSER is set to "${custom}", but there is no such browser.`);
    }
    const { version } = createRequire(import.meta.url)('playwright/package.json') as { version: string };
    if (message.includes("Executable doesn't exist")) {
      throw new BrowserUnavailableError(`Chromium is not installed. Run "npx playwright@${version} install chromium" and try again.`);
    }
    if (message.includes('missing dependencies')) {
      throw new BrowserUnavailableError(
        `Chromium needs additional system libraries. Run "npx playwright@${version} install --with-deps chromium" and try again.`
      );
    }
    throw error;
  }
}
