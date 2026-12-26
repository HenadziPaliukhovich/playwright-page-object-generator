import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { APP_PORT, PAGES_PORT, PROJECT_DIR, PROJECT_PORT } from './playwright.config';

const PAGES = `http://localhost:${PAGES_PORT}`;
const ROOT = path.resolve(import.meta.dirname, '..');
const OTHER_PAGES = {
  'long-form': 'RegistrationPage',
  table: 'UsersPage',
  spa: 'ShopPage',
  dialogs: 'AccountPage',
  iframe: 'CheckoutPage',
  russian: 'RequestPage',
};

let dir: string;

test.beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'journey-'));
});

test.afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function generateFromUrl(page: Page, file: string, className: string, language: string) {
  await page.goto('/');
  await page.getByLabel('Page Address').fill(`${PAGES}/${file}`);
  await page.getByLabel('Allow pages on this computer').check();
  await page.getByLabel('Class Name').fill(className);
  await page.getByLabel('Language').selectOption(language);
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByRole('heading', { name: className })).toBeVisible();
}

async function download(page: Page, button: string): Promise<{ name: string; content: Buffer }> {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
  return { name: file.suggestedFilename(), content: readFileSync(await file.path()) };
}

function run(commands: string, cwd: string): string {
  // Settings of this test run must not reach the tests of the new project
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(TEST_|PW_|PWTEST_|FORCE_COLOR|NODE_OPTIONS|CI$)/.test(name)));
  try {
    return execFileSync('bash', ['-ec', commands], { cwd, env, encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    throw new Error(`${commands}\n${stdout}\n${stderr}`);
  }
}

for (const [language, summary] of [
  ['typescript', /17 passed/],
  ['javascript', /17 passed/],
  ['python', /17 passed/],
] as const) {
  test(`the ${language} project runs as the setup guide says`, async ({ page }) => {
    await generateFromUrl(page, 'login.html', 'LoginPage', language);
    const { content } = await download(page, 'Download project');
    const files = Object.entries(unzipSync(content));
    for (const [name, data] of files) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), data);
    }

    await page.getByRole('tab', { name: 'Setup Guide' }).click();
    const guide = (await page.locator('.code-output').textContent())!;
    // The files that updates need cannot be written by hand
    for (const [name, data] of files.slice(2).filter(([name]) => !name.includes('/.page-objects/'))) {
      expect(guide, `${name} can be created by hand`).toContain(Buffer.from(data).toString().trim());
    }
    const [install, tests] = [...guide.matchAll(/```bash\n([^]*?)```/g)].map((match) => match[1]);

    // More pages for the same project from the command line
    const project = path.join(dir, 'playwright-tests');
    for (const [file, className] of Object.entries(OTHER_PAGES)) {
      run(
        `npm run generate -- ${PAGES}/${file}.html --allow-local --name ${className} --lang ${language} --project "${project}"`,
        ROOT
      );
    }

    // There is no screen for the command that shows the browser
    const output = run(`${install}\n${tests.replace(/^.*--headed.*$/m, '')}`, project);
    expect(output).toMatch(summary);
  });
}

test('the user chooses the elements, checks the locators and downloads the files', async ({ page }) => {
  await generateFromUrl(page, 'dialogs.html', 'AccountPage', 'typescript');
  const code = page.locator('.code-output');
  await expect(code).toContainText('menuLocator');

  await page.getByRole('tab', { name: 'Elements' }).click();
  await expect(page.getByRole('row').filter({ has: page.getByLabel('Include reason') })).toContainText('hidden at first');
  await page.getByLabel('Name of menu', { exact: true }).fill('openMenu');
  await page.getByLabel('Name of menu', { exact: true }).press('Enter');
  await expect(page.getByLabel('Name of openMenu')).toBeVisible();
  await page.getByLabel('Include export').uncheck();
  await expect(page.getByLabel('Include export')).not.toBeChecked();

  // A name that cannot be used changes nothing
  await page.getByLabel('Name of accept').fill('openMenu');
  await page.getByLabel('Name of accept').press('Enter');
  await expect(page.getByRole('alert')).toContainText('used by two elements');

  await page.getByRole('tab', { name: 'Page Object' }).click();
  await expect(code).toContainText('openMenuLocator = ');
  await expect(code).not.toContainText('exportLocator');
  await page.getByRole('button', { name: 'Check Locators' }).click();
  await expect(page.getByText(/All 15 locator\(s\) match exactly one element/)).toBeVisible();

  const pageObject = await download(page, 'Download AccountPage.ts');
  expect(pageObject.name).toBe('AccountPage.ts');
  expect(String(pageObject.content)).toContain(`goto(url = '${PAGES}/dialogs.html')`);
  await page.getByRole('tab', { name: 'Test File' }).click();
  const example = await download(page, 'Download AccountPage.spec.ts');
  expect(String(example.content)).toContain('openMenuLocator()).toBeVisible()');

  // The choice also applies to another language
  await page.getByLabel('Language').selectOption('python');
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(code).toContainText('page_obj.open_menu');
});

test('HTML can be pasted, and local pages need the permission of the user', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Page Address').fill(`${PAGES}/login.html`);
  await page.getByLabel('Class Name').fill('LoginPage');
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByRole('alert')).toContainText('allow localhost');

  await page.getByLabel('Page Address').fill('');
  await page.getByText('HTML', { exact: true }).click();
  await page.getByRole('textbox', { name: 'HTML' }).fill('<button>Sign in</button>');
  await page.getByLabel('Class Name').fill('login');
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByRole('alert')).toContainText('must start with a capital letter');

  await page.getByLabel('Class Name').fill('LoginPage');
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.locator('.code-output')).toContainText(`getByRole('button', { name: 'Sign in' })`);
  await page.getByRole('tab', { name: 'Test File' }).click();
  await expect(page.getByText('The test opens https://example.com')).toBeVisible();
});

test('the app is served to this computer only under its own name', async ({ request }) => {
  const response = await request.get('/', { headers: { host: `attacker.example:${APP_PORT}` } });
  expect(response.status()).toBe(403);
});

test('a class in the project is updated and checked when its page changes', async ({ page }) => {
  const file = (name: string) => path.join(PROJECT_DIR, name);
  for (const name of ['pages', 'tests', '.page-objects']) rmSync(file(name), { recursive: true, force: true });
  const setPage = (html: string) => page.request.put(`${PAGES}/changing.html`, { data: html });
  await setPage('<header><a href="/">Home</a><a href="/help">Help</a></header><form><label>Email <input id="email"></label><button>Sign in</button></form><button>Old</button>');

  await page.goto(`http://localhost:${PROJECT_PORT}`);
  await page.getByLabel('Page Address').fill(`${PAGES}/changing.html`);
  await page.getByLabel('Allow pages on this computer').check();
  await page.getByLabel('Class Name').fill('LoginPage');
  await page.getByRole('button', { name: 'Generate' }).click();
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByLabel(/HeaderComponent/).check();
  await expect(page.getByLabel('Name of home')).toHaveCount(0);
  await page.getByLabel('Name of signIn').fill('enter');
  await page.getByLabel('Name of signIn').press('Enter');
  await expect(page.getByLabel('Name of enter')).toBeVisible();
  await page.getByRole('button', { name: 'Save to project' }).click();
  await expect(page.getByRole('status')).toContainText('pages/LoginPage.ts');
  expect(existsSync(file('pages/HeaderComponent.ts'))).toBe(true);

  const own = '\n  mine() {}\n';
  writeFileSync(file('pages/LoginPage.ts'), readFileSync(file('pages/LoginPage.ts'), 'utf8').replace('// #endregion\n', `// #endregion\n${own}`));
  await setPage('<header><a href="/">Home</a><a href="/help">Help</a></header><form><label>E-mail <input id="email"></label><button>Log in</button></form><button type="button">New</button>');

  await page.getByRole('button', { name: /^Project/ }).click();
  await page.getByRole('button', { name: 'Check all' }).click();
  await expect(page.getByText('3 locator(s) are broken.')).toBeVisible();
  await page.getByRole('button', { name: 'Update LoginPage' }).click();
  await expect(page.getByText('2 changed, 1 new, 1 gone, 0 the same')).toBeVisible();
  await page.getByRole('button', { name: 'Update in project' }).click();
  await expect(page.getByRole('status').first()).toContainText('pages/LoginPage.ts');
  const code = readFileSync(file('pages/LoginPage.ts'), 'utf8');
  expect(code).toContain(own);
  expect(code).toContain(`enterLocator = () => this.page.getByRole('button', { name: 'Log in' })`);
  expect(code).not.toContain('oldLocator');

  await page.getByRole('button', { name: /^Project/ }).click();
  await page.getByRole('button', { name: 'Check all' }).click();
  await expect(page.getByText('All locators still find their elements.')).toBeVisible();
});

test('a page with 1000 elements can be searched and edited', async ({ page }) => {
  const rows = Array.from({ length: 500 }, (_, i) => `<div><label>Field ${i} <input></label><a href="/item/${i}">Item ${i}</a></div>`);
  await page.request.put(`${PAGES}/large.html`, { data: rows.join('') });
  await generateFromUrl(page, 'large.html', 'LargePage', 'typescript');
  await page.getByRole('tab', { name: 'Elements' }).click();
  await expect(page.getByText('1000 in the class')).toBeVisible();

  await page.getByLabel('Show', { exact: true }).selectOption('link');
  await expect(page.getByText('500 of 1000 shown')).toBeVisible();
  await page.getByRole('button', { name: 'Leave out shown' }).click();
  await expect(page.getByText('500 locators for 1000 elements')).toBeVisible();
  await page.getByLabel('Show', { exact: true }).selectOption('');
  await page.getByLabel('Search elements').fill('item 499');
  await expect(page.getByText('1 of 1000 shown')).toBeVisible();
  await page.getByLabel('Include item499').check();
  await expect(page.getByText('501 locators for 1000 elements')).toBeVisible();
});
