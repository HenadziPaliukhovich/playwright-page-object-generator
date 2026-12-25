import { load } from 'cheerio';
import type { GeneratorResult } from '../shared/types.js';

type Language = 'typescript' | 'python' | 'javascript';

interface Locator {
  method: 'getByTestId' | 'getByLabel' | 'getByRole' | 'getByPlaceholder' | 'getByText' | 'locator';
  value: string;
  role?: string;
}

// Members of the generated classes that an element must not shadow
const RESERVED_MEMBERS = new Set([
  'constructor', 'page', 'click', 'fill', 'select', 'getText', 'isVisible', 'isChecked', 'check', 'uncheck',
]);

const PYTHON_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

// "property" would break the @property decorators that follow it in the class body
const PYTHON_RESERVED_MEMBERS = new Set([
  ...PYTHON_KEYWORDS, 'property', 'page', 'click', 'fill', 'select', 'get_text', 'is_visible',
]);

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g', ў: 'u',
};

export function generatePageObject(html: string, className: string, language: Language = 'typescript'): GeneratorResult {
  const warnings: string[] = [];

  try {
    if (!html || typeof html !== 'string') {
      throw new Error('HTML must be a non-empty string');
    }

    const trimmedHtml = html.trim();
    if (trimmedHtml.length === 0) {
      throw new Error('HTML cannot be empty');
    }

    // Warn if HTML is very large (>1MB)
    if (trimmedHtml.length > 1048576) {
      warnings.push('⚠️  HTML is very large (>1MB). Generation may take 30+ seconds.');
    } else if (trimmedHtml.length > 500000) {
      warnings.push('⚠️  HTML is large (>500KB). Generation may take 10+ seconds.');
    }

    const $ = load(trimmedHtml);
    const elements = extractInteractiveElements($, warnings);

    if (elements.length === 0) {
      warnings.push('No interactive elements found in HTML. Add buttons, inputs, or links.');
    }

    const locators = generateLocators(elements, warnings, language);
    const methods = generateMethods(locators, language);
    const code = buildClass(className, locators, methods, language);
    const exampleTest = buildExampleTest(className, locators, language);
    const projectStructure = buildProjectStructure(className, language);

    return {
      code,
      exampleTest,
      projectStructure,
      elementCount: elements.length,
      locatorsGenerated: Object.keys(locators).length,
      warnings,
    };
  } catch (error) {
    throw new Error(`Failed to generate Page Object: ${String(error)}`);
  }
}

function extractInteractiveElements($: any, warnings: string[]): any[] {
  const elements: any[] = [];
  const seen = new Set<string>();
  const selectors = [
    'button',
    'input[type="text"]',
    'input[type="email"]',
    'input[type="password"]',
    'input[type="checkbox"]',
    'input[type="radio"]',
    'input[type="number"]',
    'input[type="date"]',
    'input[type="search"]',
    'input[type="file"]',
    'input[type="url"]',
    'textarea',
    'select',
    'a[href]',
    '[role="button"]',
    '[role="link"]',
  ];

  selectors.forEach((selector) => {
    try {
      $(selector).each((_: number, el: any) => {
        const $el = $(el);
        const id = $el.attr('id');
        const name = $el.attr('name');
        const text = $el.text()?.trim();
        const elementKey = `${el.name}:${id || name || text}`;

        if (!seen.has(elementKey)) {
          seen.add(elementKey);
          elements.push({
            tag: el.name,
            type: $el.attr('type'),
            name: name,
            id: id,
            text: text,
            placeholder: $el.attr('placeholder'),
            ariaLabel: $el.attr('aria-label'),
            ariaLabelledBy: $el.attr('aria-labelledby'),
            role: $el.attr('role'),
            label: findLabel($, $el),
            dataTestId: $el.attr('data-testid'),
          });
        }
      });
    } catch (err) {
      warnings.push(`Failed to parse selector: ${selector}`);
    }
  });

  return elements;
}

function findLabel($: any, $el: any): string | null {
  const id = $el.attr('id');
  if (id) {
    const $label = $(`label[for="${id}"]`);
    if ($label.length > 0) {
      const labelText = $label.text()?.trim();
      return labelText ? labelText : null;
    }
  }
  return null;
}

function generateLocators(elements: any[], warnings: string[], language: Language): Record<string, Locator> {
  const locators: Record<string, Locator> = {};
  const usedNames = new Set<string>();

  elements.forEach((el, idx) => {
    try {
      const name = generateLocatorName(el, idx, usedNames, language);

      const locator = generateLocator(el);
      if (locator) {
        locators[name] = locator;
      } else {
        warnings.push(`Could not generate locator for element at index ${idx}`);
      }
    } catch (err) {
      warnings.push(`Error generating locator for element ${idx}`);
    }
  });

  return locators;
}

function generateLocatorName(el: any, idx: number, usedNames: Set<string>, language: Language): string {
  // The first attribute that yields a usable identifier wins
  const sources = [el.dataTestId, el.id, el.name, el.placeholder, el.text?.slice(0, 25), el.ariaLabel];
  let base = sources.map((source) => camelCase(source)).find((name) => name) || `element${idx}`;

  const reserved = language === 'python' ? PYTHON_RESERVED_MEMBERS : RESERVED_MEMBERS;
  if (reserved.has(memberNames(base, language)[0])) {
    base += 'Element';
  }

  // Ensure uniqueness
  let finalBase = base;
  let counter = 1;
  while (memberNames(finalBase, language).some((member) => usedNames.has(member))) {
    finalBase = base.replace(/\d+$/, '') + counter;
    counter++;
  }

  memberNames(finalBase, language).forEach((member) => usedNames.add(member));
  return finalBase + 'Locator';
}

// Class members that an element adds: a getter and a locator function, or a single Python property
function memberNames(base: string, language: Language): string[] {
  return language === 'python' ? [snakeCase(base)] : [base, `${base}Locator`];
}

function generateLocator(el: any): Locator | null {
  // 1. Try data-testid first
  if (el.dataTestId) {
    return { method: 'getByTestId', value: el.dataTestId };
  }

  // 2. Try aria labels
  if (el.ariaLabel) {
    return { method: 'getByLabel', value: el.ariaLabel };
  }

  if (el.label) {
    return { method: 'getByLabel', value: el.label };
  }

  // 3. Try semantic roles
  if ((el.role === 'button' || el.tag === 'button') && el.text) {
    return { method: 'getByRole', role: 'button', value: el.text };
  }

  if (el.tag === 'a' && el.text) {
    return { method: 'getByRole', role: 'link', value: el.text };
  }

  // 4. Try placeholder
  if (el.placeholder) {
    return { method: 'getByPlaceholder', value: el.placeholder };
  }

  // 5. Try text content
  if (el.text && el.text.length > 0) {
    return { method: 'getByText', value: el.text };
  }

  // 6. Fallback: use ID or name
  if (el.id) {
    return { method: 'locator', value: `#${el.id}` };
  }

  if (el.name) {
    return { method: 'locator', value: `[name="${el.name}"]` };
  }

  // 7. Last resort: CSS selector by tag
  if (el.type) {
    return { method: 'locator', value: `${el.tag}[type="${el.type}"]` };
  }

  return null;
}

function renderLocator(locator: Locator, language: Language): string {
  if (language === 'python') {
    const value = JSON.stringify(locator.value);
    const args = locator.role ? `"${locator.role}", name=${value}` : value;
    return `${snakeCase(locator.method)}(${args})`;
  }

  const value = `'${escapeString(locator.value)}'`;
  const args = locator.role ? `'${locator.role}', { name: ${value} }` : value;
  return `${locator.method}(${args})`;
}

function generateMethods(locators: Record<string, Locator>, language: Language = 'typescript'): string[] {
  if (language === 'python') return generatePythonMethods();
  if (language === 'javascript') return generateJavaScriptMethods(locators);
  return generateTypeScriptMethods(locators);
}

function generateTypeScriptMethods(locators: Record<string, Locator>): string[] {
  const methods: string[] = [];
  const locatorCount = Object.keys(locators).length;

  // Only generate individual getters for small-medium page objects
  if (locatorCount <= 100) {
    Object.entries(locators).forEach(([name]) => {
      const getterName = name.replace(/Locator$/, '');
      methods.push(
        `  get ${getterName}() {`,
        `    return this.${name}();`,
        `  }`,
        ``
      );
    });
  }

  // Common action methods (always included)
  methods.push(
    `  async click(locatorFn: () => any) {`,
    `    await locatorFn().click();`,
    `  }`,
    ``,
    `  async fill(locatorFn: () => any, value: string) {`,
    `    await locatorFn().fill(value);`,
    `  }`,
    ``,
    `  async select(locatorFn: () => any, value: string) {`,
    `    await locatorFn().selectOption(value);`,
    `  }`,
    ``,
    `  async getText(locatorFn: () => any) {`,
    `    return await locatorFn().textContent();`,
    `  }`,
    ``,
    `  async isVisible(locatorFn: () => any) {`,
    `    return await locatorFn().isVisible();`,
    `  }`,
    ``,
    `  async isChecked(locatorFn: () => any) {`,
    `    return await locatorFn().isChecked();`,
    `  }`,
    ``,
    `  async check(locatorFn: () => any) {`,
    `    await locatorFn().check();`,
    `  }`,
    ``,
    `  async uncheck(locatorFn: () => any) {`,
    `    await locatorFn().uncheck();`,
    `  }`
  );

  // Add warning for very large page objects
  if (locatorCount > 100) {
    methods.unshift(
      `  // Note: This Page Object has ${locatorCount} locators. Consider splitting into multiple classes.`,
      ``
    );
  }

  return methods;
}

function generateJavaScriptMethods(locators: Record<string, Locator>): string[] {
  // Same as TypeScript but without type annotations
  const methods: string[] = [];
  const locatorCount = Object.keys(locators).length;

  if (locatorCount <= 100) {
    Object.entries(locators).forEach(([name]) => {
      const getterName = name.replace(/Locator$/, '');
      methods.push(`  get ${getterName}() {`, `    return this.${name}();`, `  }`, ``);
    });
  }

  methods.push(
    `  async click(locatorFn) {`,
    `    await locatorFn().click();`,
    `  }`,
    ``,
    `  async fill(locatorFn, value) {`,
    `    await locatorFn().fill(value);`,
    `  }`,
    ``,
    `  async select(locatorFn, value) {`,
    `    await locatorFn().selectOption(value);`,
    `  }`,
    ``,
    `  async getText(locatorFn) {`,
    `    return await locatorFn().textContent();`,
    `  }`,
    ``,
    `  async isVisible(locatorFn) {`,
    `    return await locatorFn().isVisible();`,
    `  }`
  );

  return methods;
}

function generatePythonMethods(): string[] {
  // Elements are properties returning a Locator, so helpers take the Locator itself
  return [
    `    async def click(self, locator):`,
    `        await locator.click()`,
    ``,
    `    async def fill(self, locator, value):`,
    `        await locator.fill(value)`,
    ``,
    `    async def select(self, locator, value):`,
    `        await locator.select_option(value)`,
    ``,
    `    async def get_text(self, locator):`,
    `        return await locator.text_content()`,
    ``,
    `    async def is_visible(self, locator):`,
    `        return await locator.is_visible()`
  ];
}

function buildClass(className: string, locators: Record<string, Locator>, methods: string[], language: Language = 'typescript'): string {
  if (language === 'python') return buildPythonClass(className, locators, methods);
  if (language === 'javascript') return buildJavaScriptClass(className, locators, methods);
  return buildTypeScriptClass(className, locators, methods);
}

function buildTypeScriptClass(className: string, locators: Record<string, Locator>, methods: string[]): string {
  let code = `import { Page } from '@playwright/test';\n\nexport class ${className} {\n  constructor(private page: Page) {}\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `  ${name} = () => this.page.${renderLocator(locator, 'typescript')};`
  );
  code += locatorLines.join('\n');
  code += '\n\n';
  code += methods.join('\n');
  code += '\n}';

  return code;
}

function buildJavaScriptClass(className: string, locators: Record<string, Locator>, methods: string[]): string {
  let code = `const { Page } = require('@playwright/test');\n\nclass ${className} {\n  constructor(page) {\n    this.page = page;\n  }\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `  ${name} = () => this.page.${renderLocator(locator, 'javascript')};`
  );
  code += locatorLines.join('\n');
  code += '\n\n';
  code += methods.join('\n');
  code += `\n}\n\nmodule.exports = ${className};`;

  return code;
}

function buildPythonClass(className: string, locators: Record<string, Locator>, methods: string[]): string {
  let code = `from playwright.async_api import Page\n\nclass ${className}:\n    def __init__(self, page: Page):\n        self.page = page\n\n`;

  const locatorLines = Object.entries(locators).map(
    ([name, locator]) => `    @property\n    def ${pythonCase(name)}(self):\n        return self.page.${renderLocator(locator, 'python')}`
  );
  code += locatorLines.join('\n\n');
  code += '\n\n';
  code += methods.join('\n');

  return code;
}

function pythonCase(str: string): string {
  return snakeCase(str.replace(/Locator$/, ''));
}

function snakeCase(str: string): string {
  return str
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_(?=[a-z])/, '');
}

// File name of the class, avoiding modules that cannot be imported (e.g. "import.py")
function pythonModuleName(className: string): string {
  const name = snakeCase(className);
  return PYTHON_KEYWORDS.has(name) ? `${name}_page` : name;
}

function buildExampleTest(className: string, locators: Record<string, Locator>, language: Language = 'typescript'): string {
  if (language === 'python') return buildPythonTest(className, locators);
  if (language === 'javascript') return buildJavaScriptTest(className, locators);
  return buildTypeScriptTest(className, locators);
}

function buildTypeScriptTest(className: string, locators: Record<string, Locator>): string {
  const lines: string[] = [];
  const locatorNames = Object.keys(locators);
  const firstLocatorName = locatorNames[0];
  const secondLocatorName = locatorNames[1];

  lines.push(`import { test, expect } from '@playwright/test';`);
  lines.push(`import { ${className} } from '../pages/${className}';`, ``);

  lines.push(`// Test file example for ${className}`);
  lines.push(`// Replace 'https://example.com' with your actual page URL`, ``);

  lines.push(`test.describe('${className}', () => {`);
  lines.push(`  let page${className}: ${className};`, ``);

  lines.push(`  test.beforeEach(async ({ page }) => {`);
  lines.push(`    // Navigate to your page`);
  lines.push(`    await page.goto('https://example.com');`);
  lines.push(`    page${className} = new ${className}(page);`);
  lines.push(`  });`, ``);

  lines.push(`  test('should display page elements', async () => {`);
  lines.push(`    // Verify key elements are visible`);
  if (firstLocatorName) {
    lines.push(`    await expect(page${className}.${firstLocatorName}()).toBeVisible();`);
  }
  if (secondLocatorName) {
    lines.push(`    await expect(page${className}.${secondLocatorName}()).toBeVisible();`);
  }
  lines.push(`  });`, ``);

  lines.push(`  test('should interact with elements', async () => {`);
  lines.push(`    // Example: Click an element`);
  if (firstLocatorName) {
    lines.push(`    await page${className}.click(page${className}.${firstLocatorName});`);
  }
  if (firstLocatorName) {
    lines.push(`    // Example: Fill a field`);
    lines.push(`    // await page${className}.fill(page${className}.${firstLocatorName}, 'test value');`);
  }
  lines.push(`  });`, ``);

  lines.push(`  test('should verify text content', async () => {`);
  if (firstLocatorName) {
    lines.push(`    const text = await page${className}.getText(page${className}.${firstLocatorName});`);
    lines.push(`    expect(text).toBeTruthy();`);
  }
  lines.push(`  });`);
  lines.push(`});`);

  return lines.join('\n');
}

function buildJavaScriptTest(className: string, locators: Record<string, Locator>): string {
  const firstLocatorName = Object.keys(locators)[0];
  const lines = [
    `const { test, expect } = require('@playwright/test');`,
    `const ${className} = require('../pages/${className}');`,
    ``,
    `test.describe('${className}', () => {`,
    `  let page${className};`,
    ``,
    `  test.beforeEach(async ({ page }) => {`,
    `    await page.goto('https://example.com');`,
    `    page${className} = new ${className}(page);`,
    `  });`,
    ``,
    `  test('should display elements', async () => {`,
    ...(firstLocatorName ? [`    await expect(page${className}.${firstLocatorName}()).toBeVisible();`] : []),
    `  });`,
    `});`,
  ];
  return lines.join('\n');
}

function buildPythonTest(className: string, locators: Record<string, Locator>): string {
  const firstLocatorName = Object.keys(locators)[0];
  const lines = [
    `import pytest`,
    `from playwright.async_api import async_playwright`,
    `from pages.${pythonModuleName(className)} import ${className}`,
    ``,
    `@pytest.mark.asyncio`,
    `async def test_page_elements():`,
    `    async with async_playwright() as p:`,
    `        browser = await p.chromium.launch()`,
    `        page = await browser.new_page()`,
    `        await page.goto('https://example.com')`,
    `        page_obj = ${className}(page)`,
    ``,
    ...(firstLocatorName
      ? [
          `        # Test element visibility`,
          `        assert await page_obj.is_visible(page_obj.${pythonCase(firstLocatorName)})`,
          ``,
        ]
      : []),
    `        await browser.close()`,
  ];
  return lines.join('\n');
}

function camelCase(str: string | undefined): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/[\u0400-\u04ff]/g, (c) => CYRILLIC_TO_LATIN[c] ?? ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word, i) => (i === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('')
    .replace(/^[0-9]/, (c) => '_' + c);
}

function escapeString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

function buildProjectStructure(className: string, language: Language = 'typescript'): string {
  if (language === 'python') {
    return buildPythonProjectStructure(className);
  }
  if (language === 'javascript') {
    return buildJavaScriptProjectStructure(className);
  }
  return buildTypeScriptProjectStructure(className);
}

function buildTypeScriptProjectStructure(className: string): string {
  const lines: string[] = [];

  lines.push('# 📁 Recommended Project Structure\n');
  lines.push('```');
  lines.push('my-test-project/');
  lines.push('├── pages/');
  lines.push(`│   ├── ${className}.ts          ← Save your generated class here`);
  lines.push('│   ├── LoginPage.ts             (other page objects)');
  lines.push('│   └── HeaderComponent.ts');
  lines.push('├── tests/');
  lines.push(`│   ├── ${className}.spec.ts    ← Save test file here`);
  lines.push('│   ├── login.spec.ts');
  lines.push('│   └── navigation.spec.ts');
  lines.push('├── playwright.config.ts');
  lines.push('├── package.json');
  lines.push('└── tsconfig.json');
  lines.push('```\n');

  lines.push('## 📋 Quick Setup\n');

  lines.push('### 1. Create Project Folders\n');
  lines.push('```bash');
  lines.push('mkdir -p my-test-project/{pages,tests}');
  lines.push('cd my-test-project');
  lines.push('```\n');

  lines.push('### 2. Initialize Playwright Project\n');
  lines.push('```bash');
  lines.push('npm init -y');
  lines.push('npm install --save-dev @playwright/test typescript ts-node @types/node');
  lines.push('npx playwright install');
  lines.push('```\n');

  lines.push('### 3. Create Configuration Files\n');

  lines.push('**tsconfig.json:**');
  lines.push('```json');
  lines.push('{');
  lines.push('  "compilerOptions": {');
  lines.push('    "target": "ES2020",');
  lines.push('    "module": "commonjs",');
  lines.push('    "lib": ["ES2020"],');
  lines.push('    "strict": true,');
  lines.push('    "esModuleInterop": true');
  lines.push('  }');
  lines.push('}');
  lines.push('```\n');

  lines.push('**playwright.config.ts:**');
  lines.push('```typescript');
  lines.push('import { defineConfig } from "@playwright/test";');
  lines.push('');
  lines.push('export default defineConfig({');
  lines.push('  testDir: "./tests",');
  lines.push('  use: {');
  lines.push('    baseURL: "https://your-website.com",');
  lines.push('    screenshot: "only-on-failure",');
  lines.push('    video: "retain-on-failure"');
  lines.push('  }');
  lines.push('});');
  lines.push('```\n');

  lines.push('### 4. Add Generated Files\n');
  lines.push(`1. Save generated class to: \`pages/${className}.ts\``);
  lines.push(`2. Save test file to: \`tests/${className}.spec.ts\``);
  lines.push('3. Update baseURL in playwright.config.ts\n');

  lines.push('### 5. Run Tests\n');
  lines.push('```bash');
  lines.push('npm test                          # Run all tests');
  lines.push(`npm run test -- ${className}      # Run specific test`);
  lines.push('npm run test -- --headed          # Run with browser visible');
  lines.push('npm run test -- --debug           # Debug mode');
  lines.push('```\n');

  lines.push('## 📚 Useful Links\n');
  lines.push('- [Playwright Documentation](https://playwright.dev)');
  lines.push('- [Page Object Model](https://playwright.dev/docs/test-pom)');
  lines.push('- [Running Tests](https://playwright.dev/docs/running-tests)\n');

  lines.push('## 💡 Tips\n');
  lines.push('- Import your Page Object: `import { ' + className + ' } from "../pages/' + className + '";`');
  lines.push('- Create one Page Object per page/component');
  lines.push('- Keep tests in tests/ and Page Objects in pages/');
  lines.push('- Commit both to version control\n');

  return lines.join('\n');
}

function buildJavaScriptProjectStructure(className: string): string {
  const lines = [
    '# Project Setup\n',
    '```',
    'my-test-project/',
    '├── pages/',
    `│   └── ${className}.js`,
    '├── tests/',
    `│   └── ${className}.spec.js`,
    '├── package.json',
    '└── playwright.config.js',
    '```\n',
    '## Quick Setup\n',
    '```bash',
    'npm init -y',
    'npm install --save-dev @playwright/test',
    'npx playwright install',
    '```\n',
  ];
  return lines.join('\n');
}

function buildPythonProjectStructure(className: string): string {
  const lines = [
    '# Project Setup (Python)\n',
    '```',
    'my-test-project/',
    '├── pages/',
    `│   └── ${pythonModuleName(className)}.py`,
    '├── tests/',
    `│   └── test_${pythonModuleName(className)}.py`,
    '├── requirements.txt',
    '└── pytest.ini',
    '```\n',
    '## Quick Setup\n',
    '```bash',
    'python -m venv venv',
    'source venv/bin/activate  # On Windows: venv\\Scripts\\activate',
    'pip install playwright pytest pytest-asyncio',
    'playwright install',
    '```\n',
    '## Run Tests\n',
    '```bash',
    'python -m pytest tests/',
    '```\n',
  ];
  return lines.join('\n');
}
