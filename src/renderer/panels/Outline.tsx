import type { ReactElement } from 'react'
import type { Heading } from '../../shared/types'
import { outlineRows } from './outline-rows'

export function Outline({
  headings,
  onJump,
}: {
  readonly headings: readonly Heading[]
  readonly onJump: (line: number) => void
}): ReactElement {
  const rows = outlineRows(headings)

  return (
    <section className="panel__section">
      <h2 className="panel__heading">
        Outline
        {rows.length > 0 && <span className="panel__count">{rows.length}</span>}
      </h2>

      {rows.length === 0 ? (
        <p className="panel__empty">No headings yet.</p>
      ) : (
        <ul className="panel__list">
          {rows.map((row) => (
            <li key={row.line}>
              <button
                type="button"
                className="outline"
                style={
                  row.depth === 0 ? undefined : { paddingLeft: `${String(row.depth * 0.85)}rem` }
                }
                title={row.text}
                onClick={() => {
                  onJump(row.line)
                }}
              >
                {row.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
