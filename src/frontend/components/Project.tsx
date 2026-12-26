import { useState } from 'react'
import type { LiveCheck, PageCheck, ProjectInfo, ProjectPage } from '../../shared/types'
import { messageOf, post } from '../api'
import type { Opened } from './Generator'

interface Props {
  project: ProjectInfo
  onOpen: (opened: Opened) => void
  onCreate: () => void
}

const isBroken = ({ status }: LiveCheck) => status === 'missing' || status === 'ambiguous'

/** The page objects of the project, with a check on their real pages. */
export function Project({ project, onOpen, onCreate }: Props) {
  const [checks, setChecks] = useState<Record<string, PageCheck>>({})
  // Names of the pages that are being checked, and the one that is being loaded for an update
  const [checking, setChecking] = useState<string[]>([])
  const [updating, setUpdating] = useState('')
  const [error, setError] = useState('')
  const { pages } = project
  const isBusy = checking.length > 0 || updating !== ''

  const check = async (names: string[]) => {
    setError('')
    setChecking(names)
    try {
      const { results } = await post<{ results: PageCheck[] }>('/project/check', { names })
      setChecks((current) => ({ ...current, ...Object.fromEntries(results.map((result) => [result.name, result])) }))
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setChecking([])
    }
  }

  const update = async (name: string) => {
    setError('')
    setUpdating(name)
    try {
      onOpen(await post<Opened>('/project/preview', { name }))
    } catch (reason) {
      setError(`${name}: ${messageOf(reason)}`)
    } finally {
      setUpdating('')
    }
  }

  const results = pages.map(({ name }) => checks[name]).filter(Boolean)
  const broken = results.reduce((sum, { locators }) => sum + locators.filter(isBroken).length, 0)
  const failed = results.filter((result) => result.error).length

  return (
    <section className="panel project">
      <div className="result-header">
        <div>
          <h2>Page objects of your project</h2>
          <p className="muted path">{project.dir}</p>
        </div>
        {pages.length > 0 && (
          <button className="btn primary" disabled={isBusy} onClick={() => check(pages.map(({ name }) => name))}>
            {checking.length > 1 && <span className="spinner" />}
            {checking.length > 1 ? 'Checking all pages…' : 'Check all on their pages'}
          </button>
        )}
      </div>
      {error && <div className="message error" role="alert">{error}</div>}
      {results.length === pages.length && pages.length > 0 && checking.length === 0 && (
        <div className={`message ${broken + failed === 0 ? 'success' : 'error'}`} role="status">
          {broken + failed === 0
            ? 'All locators still find their elements.'
            : [broken > 0 && `${broken} locator(s) are broken`, failed > 0 && `${failed} page(s) could not be checked`].filter(Boolean).join(', ') + '.'}
        </div>
      )}

      {pages.length === 0 ? (
        <div className="welcome">
          <p>There are no page objects here yet. The ones that you save appear in this list, so that you can check and update them when the pages change.</p>
          <button className="btn primary" onClick={onCreate}>Create the first one</button>
        </div>
      ) : (
        <ul className="page-list">
          {pages.map((page) => (
            <li key={page.name}>
              <div className="page-row">
                <div className="page-info">
                  <h3>{page.name} {page.component && <span className="badge">shared part</span>}</h3>
                  <p className="muted path">{page.file}{page.url && <> · <a href={page.url} target="_blank" rel="noreferrer">{page.url}</a></>}</p>
                </div>
                <Status page={page} check={checks[page.name]} isChecking={checking.includes(page.name)} />
                <div className="button-row">
                  <button className="btn small" disabled={isBusy || !page.url} aria-label={`Check ${page.name}`} onClick={() => check([page.name])}>Check</button>
                  <button className="btn small" disabled={isBusy || !page.url} aria-label={`Update ${page.name}`} onClick={() => update(page.name)}>
                    {updating === page.name ? 'Opening…' : 'Update…'}
                  </button>
                </div>
              </div>
              {checks[page.name] && <Problems check={checks[page.name]} />}
            </li>
          ))}
        </ul>
      )}
      {pages.length > 0 && (
        <p className="help-text">
          Update opens the page again and shows what would change before anything is saved. In CI, run <code>npx playwright-page-object-generator check</code>.
        </p>
      )}
    </section>
  )
}

function Status({ page, check, isChecking }: { page: ProjectPage; check?: PageCheck; isChecking: boolean }) {
  if (isChecking) return <span className="status muted"><span className="spinner" /> Checking…</span>
  if (!check) return <span className="status muted">{page.locators} locators{page.url ? '' : ', no address'}</span>
  if (check.error) return <span className="status"><span className="badge error">could not be checked</span></span>
  const broken = check.locators.filter(isBroken).length
  return (
    <span className="status">
      {broken > 0
        ? <span className="badge error">{broken} of {check.locators.length} broken</span>
        : <span className="badge success">all {check.locators.length} work</span>}
    </span>
  )
}

function Problems({ check: { error, warnings, locators } }: { check: PageCheck }) {
  const broken = locators.filter(isBroken)
  return (
    <>
      {error && <p className="message error">{error}</p>}
      {warnings.map((warning) => <p key={warning} className="message warning">{warning}</p>)}
      {broken.length > 0 && (
        <ul className="problems">
          {broken.map(({ name, code, status, count, line }) => (
            <li key={`${name} ${line}`}>
              <strong>{name}</strong> {status === 'missing' ? 'finds nothing' : `finds ${count} elements`} <code>{code}</code> <span className="muted">line {line}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
