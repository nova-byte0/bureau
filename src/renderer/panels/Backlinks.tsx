import type { ReactElement } from 'react'
import type { VaultNote } from '../../shared/types'

export function Backlinks({
  notes,
  onSelect,
}: {
  readonly notes: readonly VaultNote[]
  readonly onSelect: (note: VaultNote) => void
}): ReactElement {
  return (
    <section className="panel__section">
      <h2 className="panel__heading">
        Links here
        {notes.length > 0 && <span className="panel__count">{notes.length}</span>}
      </h2>

      {notes.length === 0 ? (
        <p className="panel__empty">Nothing links here yet.</p>
      ) : (
        <ul className="panel__list">
          {notes.map((note) => (
            <li key={note.path}>
              <button
                type="button"
                className="note"
                title={note.relativePath}
                onClick={() => {
                  onSelect(note)
                }}
              >
                <span className="note__title">{note.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
