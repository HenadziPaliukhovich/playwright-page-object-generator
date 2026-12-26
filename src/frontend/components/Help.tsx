import type { RefObject } from 'react'

const COMMAND = 'npx playwright-page-object-generator'

export function Help({ dialog }: { dialog: RefObject<HTMLDialogElement> }) {
  const close = () => dialog.current?.close()
  return (
    // A click on the dialog itself is one next to its content
    <dialog ref={dialog} className="help" aria-labelledby="help-title" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="help-content">
        <div className="result-header">
          <h2 id="help-title">Help</h2>
          <button className="btn" onClick={close}>Close</button>
        </div>

        <p>
          A <strong>page object</strong> is a class with the locators and actions of one page. Tests use its names, so when the
          page changes, you fix the class and not every test.
        </p>

        <h3>Pages behind a login</h3>
        <p>
          Under <strong>Login, screen and waiting</strong>, click <strong>Log in…</strong>. A browser window opens on this computer.
          Log in there as usual, then save the login. The example test uses it as well. Or copy the HTML of the page
          from DevTools and switch from Address to HTML.
        </p>

        <h3>Dialogs and menus</h3>
        <p>
          Enter what to click before the page is read, for example <code>text=New order</code>. To get a class for the dialog
          only, enter <code>[role=dialog]</code> under <strong>Only this part of the page</strong>.
        </p>

        <h3>What the locators look like</h3>
        <ul>
          <li>Test ids, labels and roles come first, as Playwright recommends. You can change the order and the test id attribute.</li>
          <li>
            A button that repeats in every table row or card becomes one locator that takes the text of the
            row: <code>deleteInRowLocator('Anna')</code>
          </li>
          <li><strong>Hidden at first</strong>: the element is in a closed menu or dialog. Open that first in your test.</li>
          <li><strong>Easily broken</strong>: only its position or CSS tells the element apart. Ask for a test id or an aria-label.</li>
          <li>Closed shadow roots cannot be read. Open ones and iframes can.</li>
        </ul>

        <h3>When the page changes</h3>
        <p>
          Put your own methods below <code>endregion</code> in the class. An update replaces only the part above it and keeps the
          names of the elements. Start the app in the folder of your Playwright project to check and update all classes in
          the <strong>Project</strong> view, or use the command line:
        </p>
        <pre tabIndex={0}>{`${COMMAND} check
${COMMAND} update
${COMMAND} --help`}</pre>

        <h3>Problems</h3>
        <dl>
          <dt>This address is not allowed</dt>
          <dd>Allow pages on this computer, or addresses of the internal network. This keeps pages from reaching other systems through the app.</dd>
          <dt>Elements are missing</dt>
          <dd>They may appear late: wait for one of them. Or they appear after a click, or only for logged-in users.</dd>
          <dt>Chromium is not installed</dt>
          <dd>Run the command in the message once, then try again.</dd>
        </dl>
      </div>
    </dialog>
  )
}
