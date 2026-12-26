import { useEffect, useRef, useState } from 'react'
import type { GeneratorResult, Language, LoadedPage, PageSettings, ProjectInfo } from '../../shared/types'
import { validateClassName, validatePageUrl } from '../../shared/validation'
import { messageOf, post } from '../api'
import { Result, type GenerateRequest } from './Result'
import { LoadFields, StyleFields } from './Settings'

const STORAGE_KEY = 'page-object-generator'
const LOAD_TIMEOUT_MS = 120_000

const SAMPLE = `<header><a href="/">Home</a> <a href="/help">Help</a></header>
<main>
  <form id="login">
    <label for="email">Email</label>
    <input id="email" type="email">
    <label for="password">Password</label>
    <input id="password" type="password">
    <label><input type="checkbox" name="remember"> Remember me</label>
    <button type="submit">Sign in</button>
  </form>
  <table>
    <tr><td>Order 1001</td><td><button>Details</button></td></tr>
    <tr><td>Order 1002</td><td><button>Details</button></td></tr>
  </table>
</main>`

/** A class of the project whose page was loaded again. */
export interface Opened {
  request: GenerateRequest
  result: GeneratorResult
}

interface Preferences {
  language?: Language
  settings?: PageSettings
}

function readPreferences(): Preferences {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

interface Props {
  project: ProjectInfo | null
  opened: Opened | null
  onProjectChange: () => void
}

export function Generator({ project, opened, onProjectChange }: Props) {
  const [source, setSource] = useState<'address' | 'html'>('address')
  const [url, setUrl] = useState('')
  const [html, setHtml] = useState('')
  const [className, setClassName] = useState('')
  const [language, setLanguage] = useState<Language>(() => readPreferences().language ?? 'typescript')
  const [settings, setSettings] = useState<PageSettings>(() => readPreferences().settings ?? {})
  // The page as it was loaded, with the address and settings that it was loaded with
  const [loaded, setLoaded] = useState<(LoadedPage & { key: string }) | null>(null)
  const [generated, setGenerated] = useState<Opened | null>(null)
  const [busy, setBusy] = useState<'' | 'load' | 'generate'>('')
  const [error, setError] = useState('')
  const [isEdited, setIsEdited] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const resultRef = useRef<HTMLElement>(null)

  // Settings of the project apply until the user changes them
  useEffect(() => {
    if (!project) return
    const { language: projectLanguage, components: _, ...defaults } = project.defaults
    if (projectLanguage) setLanguage(projectLanguage)
    setSettings((current) => ({ ...defaults, ...current }))
  }, [project?.dir])

  useEffect(() => {
    if (!opened) return
    const { request, result } = opened
    const { settings } = request
    setSource('address')
    setUrl(request.pageUrl ?? '')
    setClassName(request.className)
    setLanguage(request.language)
    setSettings(settings)
    setLoaded({ html: request.html, warnings: [], key: loadKey(request.pageUrl ?? '', settings) })
    setGenerated({ request, result })
    setIsEdited(false)
    setError('')
  }, [opened])

  useEffect(() => {
    if (!isEdited) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isEdited])

  const change = (changes: PageSettings) => setSettings((current) => ({ ...current, ...changes }))

  const generate = async (reload = false) => {
    setError('')
    const pageUrl = url.trim()
    const invalid = (source === 'address' && !pageUrl ? 'Enter the address of the page' : null)
      ?? (pageUrl ? validatePageUrl(pageUrl) : null)
      ?? (source === 'html' && !html.trim() ? 'Paste the HTML of the page' : null)
      ?? (className.trim() ? validateClassName(className.trim()) : 'Enter a class name, for example LoginPage')
    if (invalid) return setError(invalid)

    const clean = cleanSettings(settings)
    // How a login or a certificate was used belongs to one site, so only general choices are kept for the next time
    const { allowLocal, testIdAttribute, prefer, naming } = clean
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ language, settings: { allowLocal, testIdAttribute, prefer, naming } }))

    const abort = new AbortController()
    controller.current = abort
    const timer = setTimeout(() => abort.abort(), LOAD_TIMEOUT_MS)
    try {
      let pageHtml = html
      if (source === 'address') {
        const key = loadKey(pageUrl, clean)
        let page = loaded
        if (reload || page?.key !== key) {
          setBusy('load')
          const { allowLocal, allowInternal, ignoreHTTPSErrors, storageState, device, viewport, waitFor, click, within } = clean
          const body = { url: pageUrl, allowLocal, allowInternal, ignoreHTTPSErrors, storageState, device, viewport, waitFor, click, within }
          page = { ...(await post<LoadedPage>('/fetch-url', body, abort.signal)), key }
          setLoaded(page)
        }
        pageHtml = page!.html
      }

      setBusy('generate')
      const name = className.trim()
      const last = generated?.request
      const isSameClass = last?.className === name && last.pageUrl === (pageUrl || undefined)
      const request: GenerateRequest = {
        html: pageHtml, className: name, language, pageUrl: pageUrl || undefined,
        settings: { ...clean, components: last && isSameClass ? last.settings.components : project?.defaults.components },
      }
      if (last && isSameClass && last.html === pageHtml && last.settings.within === clean.within) {
        // The elements are the same, so the choices of the user still belong to them
        Object.assign(request, { names: last.names, exclude: last.exclude, fromProject: last.fromProject, previous: last.previous })
      } else if (generated && isSameClass && isEdited && last?.language === language) {
        request.previous = JSON.parse(generated.result.files.findLast(({ kind }) => kind === 'state')!.content)
      } else {
        request.fromProject = project?.pages.some((page) => page.name === name && page.language === language)
        if (!isSameClass) setIsEdited(false)
      }
      const result = await post<GeneratorResult>('/generate', request, abort.signal)
      setGenerated({ request, result })
      // On a phone, the result is below the form
      requestAnimationFrame(() => {
        if (resultRef.current && resultRef.current.getBoundingClientRect().top > innerHeight * 0.6) {
          resultRef.current.scrollIntoView({ behavior: 'smooth' })
        }
      })
    } catch (reason) {
      if (abort.signal.aborted) {
        if (controller.current === abort) setError('The page took too long to load. It may be slow or unreachable.')
      } else {
        setError(messageOf(reason))
      }
    } finally {
      clearTimeout(timer)
      if (controller.current === abort) controller.current = null
      setBusy('')
    }
  }

  const cancel = () => {
    const current = controller.current
    controller.current = null
    current?.abort()
  }

  const reset = () => {
    if (isEdited && !confirm('Discard the names and choices that you have not saved?')) return
    setUrl('')
    setHtml('')
    setClassName('')
    setLoaded(null)
    setGenerated(null)
    setError('')
    setIsEdited(false)
    change({ waitFor: undefined, click: undefined, within: undefined })
  }

  const isLoaded = source === 'address' && loaded?.key === loadKey(url.trim(), cleanSettings(settings))
  const opening = ['storageState', 'device', 'viewport', 'waitFor', 'click', 'allowInternal', 'ignoreHTTPSErrors'] as const
  const styles = ['testIdAttribute', 'prefer', 'within', 'naming'] as const

  return (
    <div className="columns">
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault()
          generate()
        }}
      >
        <fieldset disabled={busy !== ''}>
          <legend className="visually-hidden">Page</legend>
          <div className="segmented" role="radiogroup" aria-label="Source of the page">
            <label><input type="radio" name="source" checked={source === 'address'} onChange={() => setSource('address')} /> Address</label>
            <label><input type="radio" name="source" checked={source === 'html'} onChange={() => setSource('html')} /> HTML</label>
          </div>

          {source === 'html' && (
            <div className="field">
              <label htmlFor="html">HTML</label>
              <textarea
                id="html"
                className="mono"
                rows={8}
                placeholder="In DevTools, right-click <html> and choose Copy outerHTML"
                value={html}
                onChange={(e) => setHtml(e.target.value)}
                spellCheck={false}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="url">Page Address{source === 'html' && ' (for the test)'}</label>
            <input
              id="url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://example.com/login"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            {source === 'address' && (
              <label className="check">
                <input type="checkbox" checked={settings.allowLocal ?? false} onChange={(e) => change({ allowLocal: e.target.checked || undefined })} />
                Allow pages on this computer (localhost)
              </label>
            )}
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="className">Class Name</label>
              <input
                id="className"
                className="mono"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                placeholder="LoginPage"
                value={className}
                onChange={(e) => setClassName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="language">Language</label>
              <select id="language" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                <option value="typescript">TypeScript</option>
                <option value="javascript">JavaScript</option>
                <option value="python">Python</option>
              </select>
            </div>
          </div>

          {source === 'address' && (
            <Options title="Login, screen and waiting" count={opening.filter((name) => settings[name]).length}>
              <LoadFields
                settings={settings}
                onChange={change}
                url={url}
                logins={project?.logins ?? []}
                onLogin={onProjectChange}
              />
            </Options>
          )}
          <Options title="Locators and names" count={styles.filter((name) => settings[name]).length}>
            <StyleFields settings={settings} onChange={change} />
          </Options>
        </fieldset>

        {error && <div className="message error" role="alert">{error}</div>}
        <div className="button-row submit-row">
          <button type="submit" className="btn primary" disabled={busy !== ''}>
            {busy && <span className="spinner" />}
            {busy === 'load' ? 'Opening the page…' : busy === 'generate' ? 'Generating…' : 'Generate'}
          </button>
          {busy === 'load' ? (
            <button type="button" className="btn" onClick={cancel}>Cancel</button>
          ) : (
            <>
              {isLoaded && <button type="button" className="btn" disabled={busy !== ''} onClick={() => generate(true)}>Reload page</button>}
              <button type="button" className="btn quiet" disabled={busy !== ''} onClick={reset}>Reset</button>
            </>
          )}
        </div>
        {isLoaded && loaded!.warnings.map((warning) => <div key={warning} className="message warning">{warning}</div>)}
      </form>

      <section className="panel result-panel" ref={resultRef} aria-label="Result">
        {generated ? (
          <Result
            {...generated}
            project={project}
            onChange={(next) => {
              setGenerated(next)
              setIsEdited(true)
            }}
            onSaved={() => {
              setIsEdited(false)
              onProjectChange()
            }}
            onDownloaded={() => setIsEdited(false)}
          />
        ) : (
          <div className="welcome">
            <h2>From a page to a running test</h2>
            <ol>
              <li><strong>Enter the address</strong> of a page. It opens in Chromium on this computer, so pages built by JavaScript work.</li>
              <li><strong>Check the elements.</strong> Rename them, or leave out what you do not need.</li>
              <li><strong>{project ? 'Save the class to your project' : 'Download the project'}</strong> with an example test that runs right away.</li>
            </ol>
            <button
              className="btn"
              onClick={() => {
                setSource('html')
                setHtml(SAMPLE)
                setClassName('LoginPage')
              }}
            >
              Fill in a sample page
            </button>
          </div>
        )}
      </section>
    </div>
  )
}

function Options({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <details className="options">
      <summary>{title}{count > 0 && <span className="count" title={`${count} changed`}>{count}</span>}</summary>
      <div className="options-content">{children}</div>
    </details>
  )
}

function cleanSettings({ click, ...settings }: PageSettings): PageSettings {
  const selectors = click?.map((selector) => selector.trim()).filter(Boolean)
  return { ...settings, ...(selectors?.length && { click: selectors }), waitFor: settings.waitFor?.trim() || undefined, within: settings.within?.trim() || undefined }
}

// The page has to be loaded again when one of these changes
function loadKey(url: string, { testIdAttribute: _, prefer: _p, naming: _n, components: _c, ...settings }: PageSettings): string {
  return JSON.stringify([url, Object.entries(settings).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b))])
}
