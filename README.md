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
- Handles elements without IDs gracefully
- Escapes special characters properly

### Generated Code
- TypeScript, JavaScript or Python (async API)
- Valid names for any text: Cyrillic is transliterated, other scripts get a generic name
- Includes common helper methods (click, fill, select, getText, isVisible, etc.)
- Clean, readable code structure
- Example test showing how to use it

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

Icon-only buttons and links without a label, `data-testid`, `id` or `name` are reported in a warning.

## ⚙️ Technical Details

### Stack
- **Frontend:** React 18 + TypeScript + Vite (fast dev server)
- **Backend:** Express.js + Node.js (simple, lightweight)
- **Parsing:** parse5
- **Locators:** Playwright best practices built-in

### Privacy & Security
- ✅ **All processing is local** — pasted HTML is not sent anywhere
- ✅ **Runs on your machine** — the backend listens on 127.0.0.1 only
- ✅ **"Fetch" loads public pages only** — http/https, up to 5 MB; for localhost or intranet pages, paste the HTML
- ✅ **HTML is parsed safely** — not executed, just analyzed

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

# Run tests (the Python output is checked with python3)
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
│   ├── server.ts                  (Express app)
│   ├── fetch-html.ts              (URL loading)
│   └── generator.ts               (Core logic)
└── shared/
    └── types.ts                   (Shared TypeScript types)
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
