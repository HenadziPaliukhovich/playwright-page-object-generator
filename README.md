# Playwright Page Object Generator

**Turn a web page into a ready-to-use Playwright Page Object and a test that runs.**

A tool for QA engineers and developers to automate the tedious work of creating Page Object classes for Playwright tests.

## 🎯 What Problem Does It Solve?

Writing Page Object classes for Playwright tests is repetitive and error-prone:
- **Manual work:** Identifying elements and writing locators takes time on every page
- **Inconsistency:** Different people write locators different ways
- **Maintenance burden:** Locators spread across tests are hard to update when HTML changes
- **Learning curve:** Junior QA engineers need to understand Playwright syntax

**This tool generates a first version of the class for you to review and adapt.**

## ⚡ How It Works (3 Steps)

1. **Enter the page address** or paste its HTML
2. **Enter a class name** (e.g., `LoginPage`) and pick TypeScript, JavaScript or Python
3. **Download the project**: the class, an example test for your page and the configuration

Follow the Setup Guide tab to install and run it: the example test opens your page, checks elements and fills the first form.

## ✨ Features

### Page Loading
- Opens the address in Chromium and reads the page after its scripts have run, so single-page applications work
- Includes elements in iframes, and notes which ones are hidden at first (closed menus and dialogs)
- Loads public pages; pages on your computer (localhost) after you allow it

### Smart Locator Generation
- Prefers `getByTestId()`, `getByLabel()` and `getByRole()`; falls back to placeholder, text, ID and name
- Recognises `<label for>`, wrapping `<label>`, `aria-label` and `aria-labelledby`
- Adds `exact` matching or the surrounding part of the page (dialog, `main`, an ancestor with an ID) when several elements match, and a position (`nth`) with a warning if nothing else helps
- One locator with the row text as a parameter for controls that repeat in table rows or lists: `deleteInRowLocator('Anna')`
- Ignores IDs that UI libraries number anew on every load
- Names icon-only buttons and links by image `alt`, SVG `<title>` or `title`; without any of these, uses a scoped CSS selector with a warning
- Handles elements without IDs gracefully
- Escapes special characters properly

### Generated Code
- TypeScript, JavaScript (`@playwright/test`) or Python (`pytest-playwright`, sync API)
- Valid names for any text: Cyrillic is transliterated, other scripts get a generic name
- `goto()`, and `fillForm()` and `submitForm()` for the forms on the page
- Common helper methods (click, fill, select, getText, isVisible, etc.)
- Clean, readable code structure
- Example test that runs against your page without changes; it never submits a form

### Locator Check
- **Check Locators** opens the HTML in Chromium and counts the elements that each locator matches: 1 is right, 0 or several is a problem
- Runs without scripts and network access; your live website is not visited, so run your tests against the real page as well

### User-Friendly UI
- Leave out or rename elements before you take the code
- Built-in help explaining what everything does
- Real-time error messages
- Loading indicator during generation
- Copy-to-clipboard and download buttons, for single files or a complete project (.zip)
- Validation for class names and reserved keywords

### Robust & Safe
- Requests time out instead of hanging
- Validates class names against reserved keywords
- Detailed warnings for large files

## 🚀 Getting Started

### Prerequisites
- **Node.js** 22.12 or newer
- **npm** (comes with Node.js)

### Installation & Setup

```bash
# Clone the project
git clone <repo-url>
cd playwright-page-object-generator

# Install dependencies
npm install

# Install Chromium, which loads the pages (once; on Linux add --with-deps if it does not start)
npx playwright install chromium

# Start the app
npm start
```

Open **http://localhost:3001** in your browser. If the port is taken: `PORT=3002 npm start`.

### Basic Workflow

1. Enter the address of the page and click **Fetch**. For an application on your own computer, first tick **Allow pages on this computer (localhost)**.
2. Enter a class name and click **Generate**.
3. In the **Elements** tab, leave out or rename elements if you like.
4. Click **Download project (.zip)**, unpack it and run the commands of the **Setup Guide** tab. For TypeScript and JavaScript:

```bash
cd playwright-tests
npm install
npx playwright install chromium
npx playwright test
```

If the page needs a login or is in an internal network, open it in your browser, copy its HTML in DevTools (Elements tab, right-click `<html>`, Copy outerHTML) and paste it. The example test then needs a login step from you.

Not included: controls in shadow DOM (web components), and dialogs that the page creates only when they open. For such a dialog, copy the HTML while it is open.

### Example

A page with this form at `http://localhost:3000/login`:

```html
<form>
  <label for="email">Email</label>
  <input id="email" type="email" placeholder="user@example.com" />
  <label for="password">Password</label>
  <input id="password" type="password" />
  <button type="submit">Sign In</button>
</form>
```

gives this class:

```typescript
import { Page } from '@playwright/test';

export class LoginPage {
  constructor(private page: Page) {}

  emailLocator = () => this.page.getByLabel('Email');
  passwordLocator = () => this.page.getByLabel('Password');
  signInLocator = () => this.page.getByRole('button', { name: 'Sign In' });

  async goto(url = 'http://localhost:3000/login') {
    await this.page.goto(url);
  }

  async fillForm(data: {
    email?: string;
    password?: string;
  }) {
    if (data.email !== undefined) await this.emailLocator().fill(data.email);
    if (data.password !== undefined) await this.passwordLocator().fill(data.password);
  }

  async submitForm() {
    await this.signInLocator().click();
  }

  async click(locatorFn: () => any) {
    await locatorFn().click();
  }
  // ... more methods
}
```

Extend the example test with what your page should do:

```typescript
import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

test('successful login', async ({ page }) => {
  const loginPage = new LoginPage(page);

  await loginPage.goto();
  await loginPage.fillForm({ email: 'user@example.com', password: 'password123' });
  await loginPage.submitForm();

  await expect(page).toHaveURL(/dashboard/);
});
```

### Command Line

```bash
# From a page: adds pages/LoginPage.ts and tests/LoginPage.spec.ts to the project in my-tests,
# and creates the project if it does not exist
npm run generate -- https://example.com/login --name LoginPage --project my-tests

# From an application on this computer
npm run generate -- http://localhost:3000/login --allow-local --name LoginPage --project my-tests

# From a file: creates only pages/login_page.py
npm run generate -- page.html --name LoginPage --lang python --out pages

# From stdin: creates LoginPage.ts in the current directory
cat page.html | npm run generate -- --name LoginPage
```

| Option | Meaning |
| --- | --- |
| `--name` | Class name (required) |
| `--lang` | `typescript` (default), `javascript` or `python` |
| `--project` | Directory of a Playwright project for the class and the example test. Missing configuration files are created, existing ones are kept |
| `--out` | Instead of `--project`: directory for the class only, created if missing (default: current directory) |
| `--page-url` | Address for the example test if the HTML comes from a file or stdin |
| `--allow-local` | Allow loading pages from this computer (localhost) |
| `--force` | Overwrite an existing class and example test; without it the command fails |

## 💡 Why This Matters for QA

### For Manual QA Learning Automation
- **Quick start:** Paste, click, generate
- **Understand test structure:** See how Page Objects work
- **Automate faster:** Don't waste time writing boilerplate code
- **Focus on logic:** Write what to test, not how to find elements

## 📋 Supported Elements

The generator handles all common interactive elements:
- **Buttons** and links
- **All visible input types** (text, email, tel, submit, etc.)
- **Textareas**
- **Selects (dropdowns)**
- **Checkboxes and radio buttons**
- **Elements with a control role**: `button`, `link`, `tab`, `menuitem`, `switch`, `checkbox`, `radio`, `combobox`, `textbox`, `searchbox`

Icon-only buttons and links without any name, `data-testid` or `id` get a CSS locator and a warning.

## ⚙️ Technical Details

### Stack
- **Frontend:** React 18 + TypeScript + Vite (fast dev server)
- **Backend:** Express.js + Node.js (simple, lightweight)
- **Parsing:** parse5
- **Page loading and locator check:** Playwright with Chromium
- **Locators:** Playwright best practices built-in

### Privacy & Security
- ✅ **All processing is local** — pasted HTML is not sent anywhere
- ✅ **Runs on your machine** — the backend listens on 127.0.0.1 only
- ✅ **"Fetch" loads public pages only** — every request, redirect and frame of the page is checked, and addresses of internal networks are refused. Pages on this computer (localhost) load only if you allow it
- ✅ **Pages run in a separate browser** — a new Chromium profile without your cookies and logins, closed after loading
- ✅ **Pasted HTML is parsed safely** — its scripts are never executed, and the locator check blocks all network requests

## 📖 Help & Documentation

**Built-in help available in the app:**
- Click **"Show Help"** button to see detailed explanations
- Learn what Page Objects are
- See step-by-step instructions
- Review common issues and solutions
- See code examples

## 🛠️ Development

```bash
# Type checking
npm run type-check

# Run tests (needs python3 and Chromium, see Installation)
npm test

# Build for production
npm run build

# End-to-end test: uses the app in a browser, then installs and runs the generated
# projects in all languages (needs network access, python3 and Chromium; takes a few minutes)
npm run test:e2e

# Start dev server with reload at http://localhost:5173
npm run dev
```

## 📁 Project Structure

```
src/
├── frontend/
│   ├── App.tsx                    (Main component)
│   ├── App.css
│   ├── index.css
│   ├── components/
│   │   ├── Generator.tsx          (Main UI)
│   │   ├── ElementList.tsx        (Choosing and renaming elements)
│   │   └── Help.tsx               (Help panel)
│   ├── styles/
│   │   ├── Generator.css
│   │   └── Help.css
│   └── main.tsx
├── backend/
│   ├── server.ts                  (Starts the backend)
│   ├── app.ts                     (Express app)
│   ├── check-locators.ts          (Locator check in Chromium)
│   ├── render-page.ts             (Page loading in Chromium)
│   ├── filtering-proxy.ts         (Refuses internal addresses)
│   ├── fetch-html.ts              (Address checks, loading without Chromium)
│   ├── generator.ts               (Core logic: elements, locators, class)
│   ├── forms.ts                   (Form methods)
│   ├── example-test.ts            (Example test)
│   └── project.ts                 (Project files and setup guide)
├── shared/
│   ├── types.ts                   (Shared TypeScript types)
│   └── validation.ts              (Class name and language checks)
└── cli.ts                         (Command line)
e2e/                               (End-to-end test and its sample pages)
```

## 🎓 Learning Resources

### If you're new to Playwright:
- [Playwright Official Docs](https://playwright.dev)
- [Page Object Model Pattern](https://playwright.dev/docs/test-pom)
- [Locators](https://playwright.dev/docs/locators)

### If you're new to the Generator:
- See the **Help** button in the app
- Review generated example tests

## ❓ FAQ

**Q: Do I need to know TypeScript?**
A: Not to generate a class. Basic knowledge helps to review the code and write tests with it.

**Q: What if my HTML doesn't have IDs?**
A: The tool uses labels, button text, placeholders and names instead.

**Q: Can I use this for mobile apps?**
A: Currently designed for web HTML. For mobile, you'd need to adapt the HTML first.

**Q: Is the generated code production-ready?**
A: Treat it as a starting point. The example test shows that the locators find their elements; add checks for what your page should do.

**Q: What if I have errors in generated code?**
A: If a locator doesn't find its element, the page has probably changed or shows other elements than before, e.g. after a login. Edit the locator and re-run your test.

## 🤝 Contributing

Found a bug or have a feature idea? Open an issue or a pull request. Please run `npm run type-check` and `npm test` first.

## 📄 License

MIT

---

**New here? Start with the Help button in the app.**
