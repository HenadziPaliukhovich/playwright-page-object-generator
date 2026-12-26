import { useState } from 'react'
import '../styles/Help.css'

export function Help() {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="help-section">
      <button
        className="help-toggle"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
      >
        {expanded ? '▼ Hide Help' : '▶ Show Help'}
      </button>

      {expanded && (
        <div className="help-content">
          <h2>What is this app?</h2>
          <p>
            This tool turns a web page into <strong>Playwright Page Object classes</strong>.
            Page Objects are a way to organize test code by grouping related elements and actions together.
          </p>

          <h3>Why use this?</h3>
          <ul>
            <li><strong>Saves time:</strong> Generate code in seconds instead of writing it manually</li>
            <li><strong>Consistent:</strong> All elements are located using best practices</li>
            <li><strong>Maintainable:</strong> Organized code structure makes tests easier to update</li>
          </ul>

          <h3>How to use it (2 options):</h3>

          <h4>Option A: Load the page by its address (Easiest! 🚀)</h4>
          <div className="steps">
            <div className="step">
              <div className="step-number">1</div>
              <div>
                <strong>Paste Website URL</strong>
                <p>Copy the link to your page and paste it in the Page Address field.</p>
                <p className="example">Example: https://example.com/login</p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">2</div>
              <div>
                <strong>Click "Fetch"</strong>
                <p>The app opens the page in Chromium, waits for its scripts and reads the elements, also in iframes.</p>
                <p className="example">
                  For an application on your computer, tick "Allow pages on this computer (localhost)". For pages that
                  need a login or are in an internal network, use Option B.
                </p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">3</div>
              <div>
                <strong>Enter Class Name & Generate</strong>
                <p>Give your Page Object a name, then click Generate.</p>
                <p className="example">Class name must start with capital letter: LoginPage ✓</p>
              </div>
            </div>
          </div>

          <h4>Option B: Paste HTML Manually</h4>
          <div className="steps">
            <div className="step">
              <div className="step-number">1</div>
              <div>
                <strong>Copy the HTML from your browser</strong>
                <p>Open the page, log in or open the dialog that you need, then open DevTools (F12).</p>
                <p className="example">Elements tab → right-click &lt;html&gt; or the part you need → Copy → Copy outerHTML</p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">2</div>
              <div>
                <strong>Paste & Generate</strong>
                <p>Paste HTML in the text box and click Generate.</p>
                <p className="example">Enter the page address as well: the example test opens it.</p>
              </div>
            </div>
          </div>

          <h3>What you get:</h3>
          <ul>
            <li>
              <strong>Locators:</strong> Smart ways to find elements on the page
              (buttons, inputs, links, etc.)
            </li>
            <li>
              <strong>Helper Methods:</strong> Functions to interact with elements
              (click, fill, select, getText, etc.), <code>goto()</code> to open the page, and <code>fillForm()</code> and{' '}
              <code>submitForm()</code> for forms
            </li>
            <li>
              <strong>Rows:</strong> A button that repeats in every table row or list item becomes one locator that takes
              the text of the row: <code>deleteInRowLocator('Anna')</code>
            </li>
            <li>
              <strong>Example Test:</strong> Opens your page, checks elements and fills the first form without submitting it
            </li>
          </ul>

          <h3>Choose the elements and run the tests:</h3>
          <p>
            In the <strong>Elements</strong> tab, leave out what you don't need and rename the rest. Then click{' '}
            <strong>Download project (.zip)</strong> and follow the <strong>Setup Guide</strong> tab: install, run, done.
          </p>

          <h3>Check the locators:</h3>
          <p>
            <strong>Check Locators</strong> opens the HTML on the left in Chromium and counts the elements that each
            locator matches: 1 is right, 0 or several means the locator needs a fix. Scripts and network requests are
            turned off and your live website is not visited, so also run your tests against the real page.
          </p>
          <p>Chromium has to be installed once: <code>npx playwright install chromium</code></p>

          <h3>Use it from the command line:</h3>
          <pre>npm run generate -- https://example.com/login --name LoginPage --project my-tests</pre>
          <p>
            It also reads HTML files and stdin. Existing files are kept unless you add <code>--force</code>.
            All options: <code>npm run generate -- --help</code>
          </p>

          <h3>Example Workflow:</h3>
          <div className="example-box">
            <p><strong>Input (HTML):</strong></p>
            <pre>{`<form>
  <input id="email" type="email" placeholder="user@example.com" />
  <button type="submit">Sign In</button>
</form>`}</pre>

            <p><strong>Output (TypeScript Class):</strong></p>
            <pre>{`export class LoginPage {
  emailLocator = () => this.page.getByPlaceholder('user@example.com');
  signInLocator = () => this.page.getByRole('button', { name: 'Sign In' });

  async goto() { ... }
  async fillForm({ email }) { ... }
  async submitForm() { ... }
  async click(locatorFn) { ... }
}`}</pre>

            <p><strong>Use in Test:</strong></p>
            <pre>{`const loginPage = new LoginPage(page);
await loginPage.goto();
await loginPage.fillForm({ email: 'test@example.com' });
await loginPage.submitForm();`}</pre>
          </div>

          <h3>Tips for Best Results:</h3>
          <ul>
            <li>Use HTML with IDs or labels for better locators</li>
            <li>Keep HTML snippets under 100 elements for faster processing</li>
            <li>Test the generated code to make sure locators work</li>
            <li>Split large forms into multiple Page Objects if needed</li>
          </ul>

          <h3>Locator Priority (what the app prefers):</h3>
          <ol>
            <li><code>data-testid</code> - Most reliable for testing</li>
            <li><code>getByLabel()</code> - For labeled form inputs</li>
            <li><code>getByRole()</code> - For buttons and links, named by their text, icon (<code>alt</code>, SVG <code>title</code>) or <code>title</code></li>
            <li><code>getByPlaceholder()</code> - For placeholder text</li>
            <li><code>getByText()</code> - For visible text content</li>
            <li>CSS selectors - Last resort fallback</li>
          </ol>

          <h3>Common Issues & Solutions:</h3>
          <table className="issues-table">
            <tbody>
              <tr>
                <td><strong>"Class name is reserved"</strong></td>
                <td>Don't use: Page, Test, import, export, class, async, await</td>
              </tr>
              <tr>
                <td><strong>No locators generated</strong></td>
                <td>Make sure the page has buttons, inputs, or links. Controls in shadow DOM (web components) are not included.</td>
              </tr>
              <tr>
                <td><strong>Locator ends with nth()</strong></td>
                <td>Several elements look the same. Add a data-testid to get a stable locator.</td>
              </tr>
              <tr>
                <td><strong>"Hidden at first"</strong></td>
                <td>The element is in a closed menu or dialog. Open that first in your test. Dialogs that the page creates only when they open are missing: copy the HTML while the dialog is open.</td>
              </tr>
              <tr>
                <td><strong>Button or link without a name</strong></td>
                <td>An icon without any text is located by CSS, which breaks easily. Add an aria-label or a data-testid.</td>
              </tr>
              <tr>
                <td><strong>"Chromium is not installed"</strong></td>
                <td>Run <code>npx playwright install chromium</code> in the project folder, then check again.</td>
              </tr>
              <tr>
                <td><strong>Request timed out</strong></td>
                <td>The page is slow or the HTML is too large. Try with a smaller snippet.</td>
              </tr>
              <tr>
                <td><strong>Code looks incomplete</strong></td>
                <td>For 100+ elements, individual getters are skipped to keep code clean</td>
              </tr>
            </tbody>
          </table>

          <h3>For Testers (Manual QA):</h3>
          <p>
            You can use the generated code to create automated tests in Playwright.
            This automates repetitive testing tasks and makes regression testing faster.
          </p>
          <ul>
            <li>Login flows</li>
            <li>Form submissions</li>
            <li>Navigation checks</li>
            <li>Button interactions</li>
            <li>Text validations</li>
          </ul>
        </div>
      )}
    </div>
  )
}
