import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { generatePageObject } from './generator.js';
import { parseLocators, parseUrlOf, toLocator } from './locator-parser.js';

describe('parseLocators', () => {
  it('reads handwritten TypeScript classes', () => {
    const locators = parseLocators(`
      import { type Page } from '@playwright/test';
      // this.page.locator('comment')
      export class CartPage {
        readonly total: Locator;
        constructor(private readonly page: Page) {
          this.total = page.getByRole('cell', { name: /^total: "\\d+"/i, exact: true }).nth(1);
          this.note = page.locator("text=it's // not a comment");
        }
        get rows() { return this.page
          .locator(\`tr\`)
          .filter({ hasText: 'x' }); }
        row = (name: string) => this.page.getByRole('row').filter({ hasText: name }).getByRole('link', { name: 'Open (1)' });
        product(id: number) { return this.page.getByTestId(\`product-\${id}\`); }
        either = this.page.getByText('a').or(this.page.getByText('b'));
        // page-objects-ignore: appears later
        toast = this.page.getByRole('alert');
        async pay() { await this.page.getByText('Pay').click(); await this.page.goto('/'); }
      }`, 'typescript');

    expect(locators.map(({ name, steps, isOpen, skipped }) => [name, steps.map(({ method }) => method).join('.'), isOpen, Boolean(skipped)])).toEqual([
      ['total', 'getByRole.nth', false, false],
      ['note', 'locator', false, false],
      ['rows', 'locator.filter', false, false],
      ['row', 'getByRole.getByRole', true, false],
      ['product', '', false, true],
      ['either', 'getByText', false, true],
      ['either', 'getByText', false, false],
      ['toast', 'getByRole', false, true],
      ['pay', 'getByText', false, false],
    ]);
    expect(locators[0].steps[0].args).toEqual(['cell', { name: { source: '^total: "\\d+"', flags: 'i' }, exact: true }]);
    expect(locators[1].steps[0].args).toEqual([`text=it's // not a comment`]);
    expect(locators[0].line).toBe(7);
  });

  it('applies a comment behind a locator to this line only', () => {
    const locators = parseLocators(`
      class Shop {
        a = this.page.locator('#a'); // page-objects-ignore
        b = this.page.locator('#b');
        // page-objects-ignore
        c = this.page.locator('#c');
      }`, 'typescript');

    expect(locators.map(({ name, skipped }) => [name, Boolean(skipped)])).toEqual([['a', true], ['b', false], ['c', true]]);
  });

  it('reads handwritten Python classes', () => {
    const locators = parseLocators(`
class CartPage:
    def __init__(self, page):
        self.page = page  # self.page.locator("comment")
        self.total = page.get_by_role("cell", name=re.compile(r"^\\d+$", re.I), exact=True).first
        self.quote = page.get_by_text('caf\\u00e9 "x"')

    def open_item(self, name):
        self.page.get_by_role("row").filter(has_text=name).get_by_role("link", name="Open").click()
`, 'python');

    expect(locators.map(({ name, steps, isOpen }) => [name, steps, isOpen])).toEqual([
      ['total', [
        { method: 'getByRole', args: ['cell', { name: { source: '^\\d+$', flags: 'i' }, exact: true }] }, { method: 'first', args: [] },
      ], false],
      ['quote', [{ method: 'getByText', args: ['café "x"'] }], false],
      ['open_item', [{ method: 'getByRole', args: ['row'] }, { method: 'getByRole', args: ['link', { name: 'Open' }] }], true],
    ]);
  });

  it.each(['typescript', 'javascript', 'python'] as const)('finds the elements of generated %s classes', async (language) => {
    const html = `<html><body>
      <label>It's "quoted" \\ name <input name="a"></label><input name='x"y'><button>Save</button><button>Save as</button>
      <button>Go</button><button>Go</button><iframe title="Card" srcdoc="<button>Pay</button>"></iframe>
      <ul><li>Ann <a href="/a">Edit</a></li><li>Bob <a href="/b">Edit</a></li></ul>
      <x-card><template shadowrootmode="open"><button><slot></slot></button></template>In shadow</x-card></body></html>`;
    const result = generatePageObject(html, 'SamplePage', language, { pageUrl: `https://example.com/it's?a=1` });
    const parsed = parseLocators(result.code, language);
    expect(parsed).toHaveLength(result.locatorsGenerated);
    expect(parseUrlOf(result.code)).toBe(`https://example.com/it's?a=1`);

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      for (const { steps, code, isOpen } of parsed) {
        expect(await toLocator(page, steps, 'data-testid', false).count(), code).toBe(isOpen ? 2 : 1);
      }
    } finally {
      await browser.close();
    }
  });
});
