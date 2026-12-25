# Playwright Page Object Generator

**Turn HTML snippets into ready-to-use Playwright Page Object classes in seconds.**

A tool for QA engineers and developers to automate the tedious work of creating Page Object classes for Playwright tests.

## 🎯 What Problem Does It Solve?

Writing Page Object classes for Playwright tests is repetitive and error-prone:
- **Manual work:** Identifying elements and writing locators takes time on every page
- **Inconsistency:** Different people write locators different ways
- **Maintenance burden:** Locators spread across tests are hard to update when HTML changes
- **Learning curve:** Junior QA engineers need to understand Playwright syntax

**This tool generates a first version of the class for you to review and adapt.**

## ⚡ How It Works (3 Steps)

1. **Paste HTML** from your website (forms, buttons, navigation, etc.)
2. **Enter a class name** (e.g., `LoginPage`)
3. **Get TypeScript, JavaScript or Python code** with locators and helper methods

That's it! Copy, paste, and use in your Playwright tests.

## ✨ Features

### Smart Locator Generation
- Prefers `getByTestId()`, `getByLabel()` and `getByRole()`; falls back to placeholder, text, ID and name
- Recognises `<label for>`, wrapping `<label>`, `aria-label` and `aria-labelledby`
- Adds `exact` matching, or a position (`nth`) with a warning, when several elements match
- Names icon-only buttons and links by image `alt`, SVG `<title>` or `title`; without any of these, uses a scoped CSS selector with a warning
- Handles elements without IDs gracefully
- Escapes special characters properly

### Generated Code
- TypeScript, JavaScript or Python (async API)
- Valid names for any text: Cyrillic is transliterated, other scripts get a generic name
- Includes common helper methods (click, fill, select, getText, isVisible, etc.)
- Clean, readable code structure
- Example test showing how to use it

### Locator Check
- **Check Locators** opens the pasted HTML in Chromium and counts the elements that each locator matches: 1 is right, 0 or several is a problem
- Runs without scripts and network access; your live website is not visited, so run your tests against the real page as well

### User-Friendly UI
- Built-in help explaining what everything does
- Real-time error messages
- Loading indicator during generation
- Copy-to-clipboard and download buttons
- Validation for class names and reserved keywords

### Robust & Safe
- Requests time out after 30 seconds
- Validates class names against reserved keywords
- Detailed warnings for large files

## 🚀 Getting Started

### Prerequisites
- **Node.js** 22.12 or newer
- **npm** or yarn

### Installation & Setup

```bash
# Clone the project
git clone <repo-url>
cd playwright-page-object-generator

# Install dependencies
npm install

# Install Chromium for the locator check (once)
npx playwright install chromium

# Start the app
npm run dev
```

The app will open at **http://localhost:5173**

### Basic Workflow

```html
<!-- 1. Copy HTML from your website (e.g., login form) -->
<form>
  <label for="email">Email</label>
  <input id="email" type="email" placeholder="user@example.com" />
  <label for="password">Password</label>
  <input id="password" type="password" />
  <button type="submit">Sign In</button>
</form>
```

```typescript
// 2. Paste HTML, enter class name "LoginPage", click Generate
// 3. Get this TypeScript code:

import { Page } from '@playwright/test';

export class LoginPage {
  constructor(private page: Page) {}

  emailLocator = () => this.page.getByLabel('Email');
  passwordLocator = () => this.page.getByLabel('Password');
  signInLocator = () => this.page.getByRole('button', { name: 'Sign In' });

  async fill(locatorFn: () => any, value: string) {
    await locatorFn().fill(value);
  }

  async click(locatorFn: () => any) {
    await locatorFn().click();
  }
  // ... more methods
}
```

```typescript
// 4. Use in your Playwright tests
import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

test('successful login', async ({ page }) => {
  const loginPage = new LoginPage(page);
  
  await page.goto('https://yourapp.com/login');
  await loginPage.fill(loginPage.emailLocator, 'user@example.com');
  await loginPage.fill(loginPage.passwordLocator, 'password123');
  await loginPage.click(loginPage.signInLocator);
  
  await expect(page).toHaveURL('/dashboard');
});
```

### Command Line

```bash
# From a file: creates pages/login_page.py
npm run generate -- page.html --name LoginPage --lang python --out pages

# From stdin: creates LoginPage.ts in the current directory
cat page.html | npm run generate -- --name LoginPage
```

| Option | Meaning |
| --- | --- |
| `--name` | Class name (required) |
| `--lang` | `typescript` (default), `javascript` or `python` |
| `--out` | Directory for the file, created if missing (default: current directory) |
| `--force` | Overwrite an existing file; without it the command fails |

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
- **Elements with `role="button"` or `role="link"`**

Icon-only buttons and links without any name, `data-testid` or `id` get a CSS locator and a warning.

## ⚙️ Technical Details

### Stack
- **Frontend:** React 18 + TypeScript + Vite (fast dev server)
- **Backend:** Express.js + Node.js (simple, lightweight)
- **Parsing:** parse5
- **Locator check:** Playwright with Chromium
- **Locators:** Playwright best practices built-in

### Privacy & Security
- ✅ **All processing is local** — pasted HTML is not sent anywhere
- ✅ **Runs on your machine** — the backend listens on 127.0.0.1 only
- ✅ **"Fetch" loads public pages only** — http/https, up to 5 MB; for localhost or intranet pages, paste the HTML
- ✅ **HTML is parsed safely** — its scripts are never executed, and the locator check blocks all network requests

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

# Start dev server
npm run dev

# View production build
npm run preview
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
│   │   └── Help.tsx               (Help panel)
│   ├── styles/
│   │   ├── Generator.css
│   │   └── Help.css
│   └── main.tsx
├── backend/
│   ├── server.ts                  (Starts the backend)
│   ├── app.ts                     (Express app)
│   ├── check-locators.ts          (Locator check in Chromium)
│   ├── fetch-html.ts              (URL loading)
│   └── generator.ts               (Core logic)
├── shared/
│   ├── types.ts                   (Shared TypeScript types)
│   └── validation.ts              (Class name and language checks)
└── cli.ts                         (Command line)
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
A: Treat it as a starting point. The output is syntactically valid, but check the locators against your page before relying on them.

**Q: What if I have errors in generated code?**
A: If a locator doesn't find its element, the page has probably changed or renders differently from the HTML you pasted. Edit the locator and re-run your test.

## 🤝 Contributing

Found a bug or have a feature idea? Open an issue or a pull request. Please run `npm run type-check` and `npm test` first.

## 📄 License

MIT

---

**New here? Start with the Help button in the app.**
