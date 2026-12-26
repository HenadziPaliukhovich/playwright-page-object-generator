import { useState } from 'react'
import type { LoadSettings, StyleSettings } from '../../shared/types'
import { messageOf, post } from '../api'

const DEVICES = ['iPhone 15', 'iPhone SE', 'Pixel 7', 'Galaxy S24', 'iPad Mini']
const SIZES = ['1280x720', '1440x900', '1920x1080']

interface LoadProps {
  settings: LoadSettings
  onChange: (changes: LoadSettings) => void
  url: string
  logins: string[]
  onLogin: () => void
}

/** How the page is opened, apart from its address. */
export function LoadFields({ settings, onChange, url, logins, onLogin }: LoadProps) {
  const set = (settings: LoadSettings) => onChange(settings)
  return (
    <>
      <LoginField {...{ settings, onChange, url, logins, onLogin }} />
      <div className="field">
        <label htmlFor="screen">Screen</label>
        <select
          id="screen"
          value={settings.device ?? settings.viewport ?? ''}
          onChange={({ target: { value } }) =>
            set({ device: DEVICES.includes(value) ? value : undefined, viewport: SIZES.includes(value) ? value : undefined })}
        >
          <option value="">Desktop, 1280 × 720 (default)</option>
          {SIZES.slice(1).map((size) => <option key={size} value={size}>Desktop, {size.replace('x', ' × ')}</option>)}
          {DEVICES.map((device) => <option key={device}>{device}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor="waitFor">Wait for an element</label>
        <input
          id="waitFor"
          className="mono"
          placeholder="#orders tr"
          value={settings.waitFor ?? ''}
          onChange={(e) => set({ waitFor: e.target.value || undefined })}
          aria-describedby="waitFor-help"
        />
        <p id="waitFor-help" className="help-text">CSS or Playwright selector of something that appears late</p>
      </div>
      <div className="field">
        <label htmlFor="click">Click before reading the page</label>
        <textarea
          id="click"
          className="mono"
          rows={2}
          placeholder="text=New order"
          value={settings.click?.join('\n') ?? ''}
          onChange={(e) => set({ click: e.target.value ? e.target.value.split('\n') : undefined })}
          aria-describedby="click-help"
        />
        <p id="click-help" className="help-text">Opens a dialog or menu. One selector per line, clicked in this order.</p>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.allowInternal ?? false} onChange={(e) => set({ allowInternal: e.target.checked || undefined })} />
        Allow addresses of the internal network
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.ignoreHTTPSErrors ?? false} onChange={(e) => set({ ignoreHTTPSErrors: e.target.checked || undefined })} />
        Accept untrusted certificates (self-signed)
      </label>
    </>
  )
}

function LoginField({ settings, onChange, url, logins, onLogin }: LoadProps) {
  const [state, setState] = useState<'' | 'opening' | 'open' | 'saving'>('')
  const [error, setError] = useState('')

  const run = async (busy: typeof state, next: typeof state, action: () => Promise<void>) => {
    setError('')
    setState(busy)
    try {
      await action()
      setState(next)
    } catch (reason) {
      setError(messageOf(reason))
      setState('')
    }
  }
  const start = () => run('opening', 'open', async () => {
    const { device, ignoreHTTPSErrors } = settings
    await post('/login/start', { url: url.trim(), device, ignoreHTTPSErrors })
  })
  const save = () => run('saving', '', async () => {
    onChange(await post<{ storageState: string }>('/login/save', {}))
    onLogin()
  })
  const cancel = () => run('saving', '', async () => {
    await post('/login/cancel', {})
  })
  const known = settings.storageState && !logins.includes(settings.storageState) ? [...logins, settings.storageState] : logins

  return (
    <div className="field">
      <label htmlFor="login">Login</label>
      <div className="with-button">
        <select id="login" value={settings.storageState ?? ''} onChange={(e) => onChange({ storageState: e.target.value || undefined })}>
          <option value="">Not logged in</option>
          {known.map((file) => <option key={file} value={file}>{file.replace(/^\.auth\/|\.json$/g, '')}</option>)}
        </select>
        <button type="button" className="btn" onClick={start} disabled={state !== '' || !url.trim()}>
          {state === 'opening' ? 'Opening…' : 'Log in…'}
        </button>
      </div>
      {(state === 'open' || state === 'saving') && (
        <div className="message info" role="status">
          <p>Log in in the browser window that opened. When you see the page that you need, save the login.</p>
          <div className="button-row">
            <button type="button" className="btn primary small" onClick={save} disabled={state === 'saving'}>Save login</button>
            <button type="button" className="btn small" onClick={cancel} disabled={state === 'saving'}>Cancel</button>
          </div>
        </div>
      )}
      {error && <div className="message error" role="alert">{error}</div>}
      <p className="help-text">Cookies and storage stay on this computer in the folder .auth. Your password is not saved.</p>
    </div>
  )
}

const PREFERENCES = [
  { value: '', label: 'Test id, label, role (default)' },
  { value: 'role,label,testId', label: 'Role, label, test id' },
  { value: 'label,role,testId', label: 'Label, role, test id' },
  { value: 'testId,css', label: 'Test id, CSS (id, name)' },
]

interface StyleProps {
  settings: StyleSettings
  onChange: (changes: StyleSettings) => void
}

/** What the class looks like. */
export function StyleFields({ settings, onChange }: StyleProps) {
  const prefer = settings.prefer?.join() ?? ''
  return (
    <>
      <div className="field">
        <label htmlFor="testId">Test id attribute</label>
        <input
          id="testId"
          className="mono"
          placeholder="data-testid"
          value={settings.testIdAttribute ?? ''}
          onChange={(e) => onChange({ testIdAttribute: e.target.value.trim() || undefined })}
        />
      </div>
      <div className="field">
        <label htmlFor="prefer">Preferred locators</label>
        <select
          id="prefer"
          value={prefer}
          onChange={(e) => onChange({ prefer: e.target.value ? (e.target.value.split(',') as StyleSettings['prefer']) : undefined })}
        >
          {PREFERENCES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          {!PREFERENCES.some(({ value }) => value === prefer) && <option value={prefer}>{prefer.replace(/,/g, ', ')}</option>}
        </select>
      </div>
      <div className="field">
        <label htmlFor="within">Only this part of the page</label>
        <input
          id="within"
          className="mono"
          placeholder="[role=dialog]"
          value={settings.within ?? ''}
          onChange={(e) => onChange({ within: e.target.value || undefined })}
          aria-describedby="within-help"
        />
        <p id="within-help" className="help-text">Selector of a dialog or another part that should have its own class</p>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.naming === 'typed'} onChange={(e) => onChange({ naming: e.target.checked ? 'typed' : undefined })} />
        Add the kind of element to names (signInButton)
      </label>
    </>
  )
}
