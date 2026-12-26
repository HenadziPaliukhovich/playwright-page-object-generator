import type { GeneratedElement } from '../../shared/types'

interface Props {
  elements: GeneratedElement[]
  disabled: boolean
  onRename: (id: number, name: string) => void
  onToggle: (ids: number[], included: boolean) => void
}

export function ElementList({ elements, disabled, onRename, onToggle }: Props) {
  const allIncluded = elements.every(({ included }) => included)

  return (
    <div className="element-list">
      <p className="help-text">
        Clear the checkbox to leave an element out. Change a name and press Enter to rename it in the class and the test.
      </p>
      <table>
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Include all elements"
                checked={allIncluded}
                disabled={disabled}
                onChange={() => onToggle(elements.map(({ id }) => id), !allIncluded)}
              />
            </th>
            <th>Name</th>
            <th>Locator</th>
          </tr>
        </thead>
        <tbody>
          {elements.map(({ id, name, code, included, hidden }) => (
            <tr key={id} className={included ? '' : 'excluded'}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Include ${name}`}
                  checked={included}
                  disabled={disabled}
                  onChange={() => onToggle([id], !included)}
                />
              </td>
              <td>
                <input
                  key={name}
                  type="text"
                  aria-label={`Name of ${name}`}
                  defaultValue={name}
                  disabled={!included}
                  readOnly={disabled}
                  onBlur={(e) => e.target.value.trim() !== name && onRename(id, e.target.value.trim())}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              </td>
              <td>
                <code>{code}</code>
                {hidden && <span className="badge" title="For example in a closed menu or dialog">hidden at first</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
