# Playwright Page Object Generator

Creates Playwright page objects from your real web pages, updates them when the pages change, and checks in CI that their locators still work. For TypeScript, JavaScript and Python, in a web app or on the command line. Everything runs on your computer.

- **Generate**: opens a page in Chromium, also behind a login, and writes a class with locators, form methods and an example test that runs.
- **Update**: replaces only the generated part of a class. Your own methods and names stay.
- **Check**: counts the matches of every locator on the real page and fails the build when one is broken.

## Install

You need Node.js 22.12 or newer.

The package is not on npm yet, so build it from a clone:

```bash
git clone https://github.com/HenadziPaliukhovich/playwright-page-object-generator.git
cd playwright-page-object-generator
npm install
npm pack          # creates playwright-page-object-generator-1.0.0.tgz
```

Then install it in your Playwright project, together with the browser that opens the pages:

```bash
cd my-tests
npm install --save-dev /path/to/playwright-page-object-generator-1.0.0.tgz
npx playwright install chromium     # on Linux, add --with-deps if it does not start
npx playwright-page-object-generator
```

The last command opens the web app at http://localhost:3001. To try it without installing, run `npm start` in the clone.

## Web app

1. Enter the address of the page and a class name, and click **Generate**. For an application on your own computer, tick **Allow pages on this computer**.
2. In the **Elements** tab, rename elements or leave out what you do not need. Parts such as a header can get a class of their own.
3. Click **Save to project**, or **Download project (.zip)** if you do not have a Playwright project yet. The **Setup Guide** tab has the commands to run it.

Started in the folder of a Playwright project, the app also has a **Project** view. It lists your page objects, checks them on their pages, and shows what an update would change before you save it.

You can also paste HTML instead of an address: right-click `<html>` in DevTools and choose Copy outerHTML.

## What you get

A page with this form

```html
<form>
  <label for="email">Email</label>
  <input id="email" type="email" />
  <label for="password">Password</label>
  <input id="password" type="password" />
  <button type="submit">Sign In</button>
</form>
```

gives this class, plus a small getter for each locator and helpers such as `click` and `isVisible`:

```typescript
export class LoginPage {
  constructor(protected readonly page: Page) {}

  // #region Generated: updates replace this part. Put your own code below "endregion".
  emailLocator = () => this.page.getByLabel('Email');
  passwordLocator = () => this.page.getByLabel('Password');
  signInLocator = () => this.page.getByRole('button', { name: 'Sign In' });

  async goto(url = 'http://localhost:3000/login') {
    await this.page.goto(url);
  }

  async fillForm(data: { email?: string; password?: string }) { /* … */ }

  async submitForm() {
    await this.signInLocator().click();
  }
  // #endregion

  // Your own methods go here
}
```

- Locators use test ids, labels and roles first, and are made to match exactly one element.
- A button that repeats in table rows, lists or cards becomes one locator: `deleteInRowLocator('Anna')`.
- Elements that only CSS or their position tells apart get a warning, because such locators break easily.
- Elements in iframes and open shadow roots are included. Ids that UI libraries number anew on every load are not used.

## Command line

```bash
# One page: adds pages/LoginPage.ts and tests/LoginPage.spec.ts, and the configuration if it is missing
npx playwright-page-object-generator generate https://example.com/login --name LoginPage --project .

# A dialog that opens after a click
npx playwright-page-object-generator generate https://example.com/orders --name NewOrderDialog --project . \
  --click "text=New order" --within "[role=dialog]"

# Pages changed: show the differences, then update
npx playwright-page-object-generator update --dry-run
npx playwright-page-object-generator update

# Do all locators still work?
npx playwright-page-object-generator check
```

`page-objects` is a shorter name for the same command. Every command explains its options with `--help`:

| Command | What it does |
| --- | --- |
| `ui` | Web app (default) |
| `init` | Creates `page-objects.config.json` |
| `login` | Saves a login for the other commands |
| `generate` | One class from an address, an HTML file or stdin |
| `update` | Generates the classes of the project again |
| `check` | Checks the locators on the real pages |

### Your own code is safe

`update` replaces what is between `#region Generated` and `#endregion`. It recognises elements that changed their text or position by a test id, id, name or link address, and the only submit button of a page, so they keep their names. Other elements with a new text count as new ones. It stops with a message, and writes nothing to that class, if you edited the generated part or if most elements are gone, for example because the page shows an error. It also names generated methods that are gone or have another name now, and the tests that still use them.

What the generator knows about each class is in `.page-objects/`. Commit this folder.

### Several pages

`init` creates `page-objects.config.json`. `update` then generates every page in it:

```json
{
  "language": "typescript",
  "testIdAttribute": "data-test",
  "storageState": ".auth/example.com.json",
  "components": { "HeaderComponent": "header" },
  "pages": [
    { "name": "LoginPage", "url": "https://example.com/login", "storageState": null },
    { "name": "OrdersPage", "url": "https://example.com/orders", "waitFor": "#orders tr" },
    { "name": "OrdersPhonePage", "url": "https://example.com/orders", "device": "iPhone 15" }
  ]
}
```

These settings can stand at the top for all pages, or at one page. `null` switches off a setting from the top.

| Setting | Meaning |
| --- | --- |
| `allowLocal`, `allowInternal` | Open pages on this computer, or in the internal network |
| `ignoreHTTPSErrors` | Accept untrusted certificates, such as self-signed ones |
| `storageState` | File with a saved login |
| `device`, `viewport` | For example `"Pixel 7"` or `"1440x900"` |
| `waitFor` | Selector of an element that appears late |
| `click` | List of selectors to click before the page is read |
| `testIdAttribute` | Default: `data-testid` |
| `prefer` | Order of locators, for example `["role", "label"]`. Kinds: `testId`, `label`, `role`, `placeholder`, `text`, `css` |
| `naming` | `"typed"` adds the kind of element: `signInButton` |
| `within` | Only elements in this part of the page |
| `components` | Shared parts with a class of their own, by selector |

### Pages behind a login

```bash
npx playwright-page-object-generator login https://example.com/login
```

Log in in the window that opens, then press Enter in the terminal. In the web app, use **Log in…** instead. Cookies and local storage are saved in `.auth/`, readable only by you and ignored by Git. Your password is not saved. Anyone who has this file is logged in as you, so do not share it.

If the site uses HTTP basic authentication, set `PAGE_OBJECTS_HTTP_USER` and `PAGE_OBJECTS_HTTP_PASSWORD`. Your tests do not read these variables: set `httpCredentials` in the Playwright configuration for them.

### In CI

```yaml
- run: npm ci
- run: npx playwright install --with-deps chromium
- run: npx playwright-page-object-generator check
```

The exit code is 0 if all locators work, 1 if some are broken and 2 if a page could not be checked. `--json` writes the details. `check pages/CartPage.ts --url https://example.com/cart` also checks a class that you wrote by hand. A locator that is only there sometimes can be skipped with the comment `page-objects-ignore`.

## Docker

```bash
docker build -t page-objects .

# Web app for the project in the current folder
docker run --rm --init -p 127.0.0.1:3001:3001 -v "$PWD:/work" page-objects

# One command
docker run --rm --init -v "$PWD:/work" page-objects check --project /work
```

The container runs as user 1001, which must be able to write to the folder. If your user has another id, add `--user "$(id -u):$(id -g)" -e HOME=/tmp`. The login window needs a screen, so run `login` outside of the container.

## Environment variables

| Variable | Meaning |
| --- | --- |
| `PORT` | Port of the web app (default: 3001) |
| `HOST` | Address to listen on (default: 127.0.0.1) |
| `PAGE_OBJECTS_BROWSER` | Another browser: `chrome`, `msedge` or a path |
| `PAGE_OBJECTS_PROXY` | HTTP proxy of your company, for example `http://proxy:8080` |
| `PAGE_OBJECTS_HTTP_USER`, `PAGE_OBJECTS_HTTP_PASSWORD` | HTTP basic authentication |

## Privacy and safety

- Nothing is sent anywhere, apart from the requests of the pages that you open.
- The app answers only on this computer, and only under `localhost`.
- Public addresses are allowed by default. Pages on this computer and in the internal network need your permission, which also holds for redirects and frames.
- Each page opens in a fresh browser profile without your own cookies. The example test never submits a form.

## Limits

- Closed shadow roots cannot be read.
- JavaScript classes are made for CommonJS. In a project with `"type": "module"`, generate TypeScript: Playwright runs it in JavaScript projects as well.
- Logins that a site keeps only in `sessionStorage` cannot be saved. Paste the HTML instead.
- `check` takes about 8 seconds for a page with 1000 controls and over a minute for one with 5000. Leave out elements that you do not need, or use `within`.
- `check` only sees the page after it has opened, plus your `click` steps. It reports elements that need more steps as missing. Skip those with `page-objects-ignore`.

## Development

```bash
npm install
npx playwright install chromium
npm run dev            # http://localhost:5173, reloads on changes
npm run type-check
npm test               # needs python3
npm run test:package   # packs the package and installs it in an empty folder
npm run test:e2e       # uses the app and runs generated projects; needs network and python3, takes minutes
```

| Folder | Content |
| --- | --- |
| `src/backend/generator.ts`, `code.ts`, `dom.ts` | From HTML to locators and a class |
| `src/backend/maintain.ts`, `project-store.ts`, `source-code.ts` | Update, check and the files of a project |
| `src/backend/render-page.ts`, `filtering-proxy.ts`, `login.ts` | Opening pages |
| `src/backend/app.ts`, `src/cli.ts` | Web and command line interface |
| `src/frontend/` | Web app (React) |
| `src/shared/` | Types and checks for both |
| `e2e/` | End-to-end tests and their pages |

To release: change the version in `package.json`, describe it in [CHANGELOG.md](CHANGELOG.md), add the repository secret `NPM_TOKEN`, and start **Publish to npm** on the Actions tab. It is a dry run unless you untick that. When you change the Playwright version, change it in the `Dockerfile` too.

## License

[MIT](LICENSE)
