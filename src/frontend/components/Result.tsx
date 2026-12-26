import { strToU8, zipSync } from 'fflate'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Changes, GeneratorResult, Language, LocatorCheck, PageSettings, ProjectInfo, SavedPage } from '../../shared/types'
import { messageOf, post } from '../api'
import { Code } from './Code'
import { ElementList } from './ElementList'

// Several quick changes of the user become one request
const EDIT_DELAY_MS = 200

export interface GenerateRequest {
  html: string
  className: string
  language: Language
  pageUrl?: string
  names?: Record<number, string>
  exclude?: number[]
  settings: PageSettings
  fromProject?: boolean
  previous?: SavedPage
}

interface Props {
  request: GenerateRequest
  result: GeneratorResult
  project: ProjectInfo | null
  onChange: (next: { request: GenerateRequest; result: GeneratorResult }) => void
  onSaved: () => void
  onDownloaded: () => void
}

const TABS = [
  { id: 'code', title: 'Page Object' },
  { id: 'test', title: 'Test File' },
  { id: 'elements', title: 'Elements' },
  { id: 'setup', title: 'Setup Guide' },
] as const

type Tab = (typeof TABS)[number]['id']

export function Result({ request, result, project, onChange, onSaved, onDownloaded }: Props) {
  const [tab, setTab] = useState<Tab>('code')
  // Requests with changes that the backend has not confirmed yet, each one with the changes of the ones before it
  const [drafts, setDrafts] = useState<GenerateRequest[]>([])
  const draft = drafts.at(-1)
  // The version of the class that is shown with the message
  const [editError, setEditError] = useState<{ request: GenerateRequest; message: string } | null>(null)
  const [version, setVersion] = useState(0)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<{ files: string[] } | { error: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef(0)

  // Changes and messages belong to one version of the class
  useEffect(() => {
    clearTimeout(timer.current)
    latest.current++
    setDrafts([])
    setCopied(false)
  }, [request])
  useEffect(() => setSaved(null), [result])

  const edit = (changes: Partial<GenerateRequest>) => {
    const next = [...drafts, { ...(draft ?? request), ...changes }]
    const id = ++latest.current
    setDrafts(next)
    setEditError(null)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => confirmDrafts(next, id), EDIT_DELAY_MS)
  }
  // A change that is refused is undone, but the ones before it stay
  const confirmDrafts = async (pending: GenerateRequest[], id: number) => {
    let message = ''
    while (pending.length > 0) {
      const next = pending[pending.length - 1]
      try {
        const updated = await post<GeneratorResult>('/generate', next)
        if (id !== latest.current) return
        onChange({ request: next, result: updated })
        if (message) setEditError({ request: next, message })
        break
      } catch (reason) {
        if (id !== latest.current) return
        message ||= messageOf(reason)
        pending = pending.slice(0, -1)
        setDrafts(pending)
        setEditError({ request, message })
      }
    }
    if (message) setVersion((current) => current + 1)
  }

  const excluded = (draft ?? request).exclude ?? result.elements.filter(({ included }) => !included).map(({ id }) => id)
  const rename = (id: number, name: string) => {
    const { [id]: _, ...names } = (draft ?? request).names ?? {}
    // An empty name brings back the generated one
    edit({ names: name ? { ...names, [id]: name } : names })
  }
  const toggle = (ids: number[], included: boolean) => {
    const changed = new Set(ids)
    const others = excluded.filter((id) => !changed.has(id))
    edit({ exclude: included ? others : [...others, ...ids] })
  }

  const excludedIds = new Set(excluded)
  const elements = draft ? result.elements.map((element) => ({ ...element, included: !excludedIds.has(element.id) })) : result.elements
  const components = (draft ?? request).settings.components ?? {}
  const existing = project?.pages.find(({ name }) => name === request.className)

  const save = async () => {
    setSaving(true)
    setSaved(null)
    try {
      // Names from an earlier version are sent as well, because the project may not have them yet
      const names = Object.fromEntries(result.elements.map(({ id, name }) => [id, name]))
      const { previous: _, ...body } = request
      const { files } = await post<{ files: string[] }>('/project/save', { ...body, names, exclude: excluded })
      setSaved({ files })
      onSaved()
    } catch (reason) {
      setSaved({ error: messageOf(reason) })
    } finally {
      setSaving(false)
    }
  }

  const text = tab === 'code' ? result.code : tab === 'test' ? result.exampleTest : result.projectStructure
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setSaved({ error: 'The browser did not allow copying. Select the code and copy it yourself.' })
    }
  }

  // The class and the example test are the first two files of the project
  const file = tab === 'code' ? result.files[0] : tab === 'test' ? result.files[1] : undefined
  const fileName = file?.path.split('/').pop()
  const downloadProject = () => {
    const files = result.files.map(({ path, content }) => [`playwright-tests/${path}`, strToU8(content)])
    download(zipSync(Object.fromEntries(files)), 'playwright-tests.zip', 'application/zip')
    onDownloaded()
  }

  const selectWithKeys = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const index = TABS.findIndex(({ id }) => id === tab)
    const next = TABS[(index + step + TABS.length) % TABS.length].id
    setTab(next)
    document.getElementById(`tab-${next}`)?.focus()
  }

  return (
    <>
      <div className="result-header">
        <div>
          <h2>{request.className}</h2>
          <p className="muted">
            {result.locatorsGenerated} locators for {result.elementCount} elements
          </p>
        </div>
        <div className="button-row">
          {project && (
            <button className="btn primary" onClick={save} disabled={saving || draft !== undefined}>
              {saving ? 'Saving…' : existing ? 'Update in project' : 'Save to project'}
            </button>
          )}
          <button className={`btn ${project ? '' : 'primary'}`} onClick={downloadProject} disabled={draft !== undefined}>Download project (.zip)</button>
        </div>
      </div>

      {saved && 'files' in saved && (
        <div className="message success" role="status">
          {saved.files.length === 0 ? 'Nothing to save: the project already has this version.' : <>Saved <code>{saved.files.join(', ')}</code></>}
        </div>
      )}
      {saved && 'error' in saved && <div className="message error" role="alert">{saved.error}</div>}
      {result.changes && <ChangeList changes={result.changes} />}
      {result.warnings.length > 0 && (
        <details className="message warning" open={result.warnings.length === 1}>
          <summary>{result.warnings.length === 1 ? '1 hint' : `${result.warnings.length} hints`} for more stable locators</summary>
          <ul>
            {result.warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
        </details>
      )}

      <div className="tabs" role="tablist" aria-label="Result" onKeyDown={selectWithKeys}>
        {TABS.map(({ id, title }) => (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            aria-selected={tab === id}
            aria-controls="tab-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => {
              setTab(id)
              setCopied(false)
            }}
          >
            {title}
          </button>
        ))}
      </div>

      <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {editError?.request === request && <div className="message error" role="alert">{editError.message}</div>}
        {tab === 'test' && !request.pageUrl && (
          <p className="message info">The test opens https://example.com. Enter the page address and generate again to test your page.</p>
        )}

        {tab === 'elements' ? (
          <>
            {result.parts.length > 0 && (
              <fieldset className="parts">
                <legend>Parts that other pages share</legend>
                <p className="help-text">With a class of its own, a part is generated once and every page uses it.</p>
                {result.parts.map(({ name, selector, count }) => {
                  const current = Object.keys(components).find((key) => components[key] === selector)
                  return (
                    <label key={selector} className="check">
                      <input
                        type="checkbox"
                        checked={current !== undefined}
                        onChange={() => {
                          const { [current ?? '']: _, ...others } = components
                          edit({ settings: { ...request.settings, components: current ? others : { ...components, [name]: selector } } })
                        }}
                      />
                      <span><code>{current ?? name}</code> for {selector} ({count} elements)</span>
                    </label>
                  )
                })}
              </fieldset>
            )}
            <ElementList elements={elements} version={version} onRename={rename} onToggle={toggle} />
          </>
        ) : (
          <>
            <div className="code-actions">
              <button onClick={copy} className="btn small">{copied ? 'Copied' : 'Copy to Clipboard'}</button>
              {file && (
                <button onClick={() => download(file.content, fileName!, 'text/plain')} className="btn small">
                  Download {fileName}
                </button>
              )}
            </div>
            <Code text={text} label={TABS.find(({ id }) => id === tab)!.title} />
          </>
        )}
        {tab === 'code' && result.locators.length > 0 && <Checks key={result.code} request={request} />}
      </div>
    </>
  )
}

/** Differences to the version of the class in the project. */
function ChangeList({ changes: { unchanged, changed, added, removed } }: { changes: Changes }) {
  if (changed.length + added.length + removed.length === 0) {
    return <div className="message success">No changes to the earlier version: all {unchanged} locators are the same.</div>
  }
  return (
    <details className="message info" open>
      <summary>
        Changes to the earlier version: {changed.length} changed, {added.length} new, {removed.length} gone, {unchanged} the same
      </summary>
      <ul className="change-list">
        {changed.map(({ name, from, to }) => (
          <li key={name}><span className="badge">changed</span> <strong>{name}</strong> <code>{from}</code> → <code>{to}</code></li>
        ))}
        {added.map(({ name, code }) => <li key={name}><span className="badge success">new</span> <strong>{name}</strong> <code>{code}</code></li>)}
        {removed.map(({ name, code }) => <li key={name}><span className="badge error">gone</span> <strong>{name}</strong> <code>{code}</code></li>)}
      </ul>
    </details>
  )
}

function Checks({ request }: { request: GenerateRequest }) {
  const [checks, setChecks] = useState<LocatorCheck[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const problems = checks?.filter(({ count }) => count !== 1) ?? []

  const check = async () => {
    setChecks(null)
    setError('')
    setChecking(true)
    try {
      const { fromProject: _, ...body } = request
      setChecks((await post<{ results: LocatorCheck[] }>('/check-locators', { ...body, fromProject: request.fromProject })).results)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="check-section">
      <div>
        <h3>Does every locator find its element?</h3>
        <p className="help-text">Counts the matches in the HTML that the class was made from, without scripts and network.</p>
      </div>
      <button onClick={check} disabled={checking} className="btn">
        {checking && <span className="spinner" />}
        {checking ? 'Checking…' : 'Check Locators'}
      </button>
      {error && <div className="message error" role="alert">{error}</div>}
      {checks && (
        <div className={`message ${problems.length === 0 ? 'success' : 'error'}`} role="status">
          {problems.length === 0
            ? `All ${checks.length} locator(s) match exactly one element.`
            : `${problems.length} of ${checks.length} locator(s) do not match exactly one element.`}
          {problems.length > 0 && (
            <ul>
              {problems.map(({ name, code, count }) => <li key={name}><strong>{name}</strong>: {count} matches <code>{code}</code></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function download(content: BlobPart, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
