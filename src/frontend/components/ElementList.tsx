import { memo, useMemo, useState } from 'react'
import type { GeneratedElement } from '../../shared/types'

// More rows at once would make the page slow
const PAGE_SIZE = 200

interface Props {
  elements: GeneratedElement[]
  // Changes when names were refused, so that the fields show the real names again
  version: number
  onRename: (id: number, name: string) => void
  onToggle: (ids: number[], included: boolean) => void
}

export function ElementList({ elements, version, onRename, onToggle }: Props) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)

  const kinds = useMemo(() => [...new Set(elements.map(({ kind }) => kind))].sort(), [elements])
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return elements.filter((element) => {
      const text = `${element.name} ${element.code}`.toLowerCase()
      if (!words.every((word) => text.includes(word))) return false
      if (filter === 'included') return element.included
      if (filter === 'excluded') return !element.included
      if (filter === 'fragile') return element.fragile
      if (filter === 'hidden') return element.hidden
      return !filter || element.kind === filter
    })
  }, [elements, search, filter])
  const isFiltered = shown.length !== elements.length
  const included = shown.filter((element) => element.included).length

  return (
    <div className="element-list">
      <div className="toolbar">
        <input
          type="search"
          aria-label="Search elements"
          placeholder="Search names and locators"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All elements</option>
          <option value="included">In the class</option>
          <option value="excluded">Left out</option>
          <option value="fragile">Easily broken</option>
          <option value="hidden">Hidden at first</option>
          <optgroup label="Kind">
            {kinds.map((kind) => <option key={kind} value={kind}>{kind[0].toUpperCase() + kind.slice(1)}</option>)}
          </optgroup>
        </select>
        <span className="muted" aria-live="polite">
          {isFiltered ? `${shown.length} of ${elements.length} shown, ` : ''}{included} in the class
        </span>
        <span className="actions">
          <button className="btn small" disabled={included === shown.length} onClick={() => onToggle(shown.map(({ id }) => id), true)}>
            Include {isFiltered ? 'shown' : 'all'}
          </button>
          <button className="btn small" disabled={included === 0} onClick={() => onToggle(shown.map(({ id }) => id), false)}>
            Leave out {isFiltered ? 'shown' : 'all'}
          </button>
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="empty-note">{elements.length === 0 ? 'The page has no buttons, links or fields.' : 'No element matches.'}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th><span className="visually-hidden">In the class</span></th>
              <th>Name</th>
              <th>Locator</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, limit).map((element) => (
              <Row key={element.id} {...element} version={version} onRename={onRename} onToggle={onToggle} />
            ))}
          </tbody>
        </table>
      )}
      {shown.length > limit && (
        <button className="btn" onClick={() => setLimit(limit + PAGE_SIZE)}>
          Show {Math.min(PAGE_SIZE, shown.length - limit)} more of {shown.length - limit}
        </button>
      )}
    </div>
  )
}

type RowProps = GeneratedElement & Pick<Props, 'version' | 'onRename' | 'onToggle'>

const Row = memo(function Row({ id, name, code, included, hidden, fragile, version, onRename, onToggle }: RowProps) {
  return (
    <tr className={included ? '' : 'excluded'}>
      <td>
        <input type="checkbox" aria-label={`Include ${name}`} checked={included} onChange={() => onToggle([id], !included)} />
      </td>
      <td>
        <input
          key={`${name} ${version}`}
          type="text"
          aria-label={`Name of ${name}`}
          defaultValue={name}
          disabled={!included}
          spellCheck={false}
          autoCapitalize="none"
          onBlur={(e) => e.target.value.trim() !== name && onRename(id, e.target.value.trim())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') e.currentTarget.value = name
          }}
        />
      </td>
      <td>
        <code>{code}</code>
        {hidden && <span className="badge" title="For example in a closed menu or dialog">hidden at first</span>}
        {fragile && <span className="badge warning" title="Found by its position or by CSS, so it breaks when the page changes. A test id would help.">easily broken</span>}
      </td>
    </tr>
  )
})
