import type { ReactElement } from 'react'
import type { VaultNote } from '../../shared/types'

/**
 * What links here.
 *
 * The inverse of the link map, computed in main and never stored. This is the
 * panel that makes a vault feel connected rather than like a pile of files: it
 * is the only place the app tells you something you did not type.
 *
 * An empty list is the normal state for a new note and is said plainly rather
 * than hidden, because "nothing links here yet" is information too.
 */
export function Backlinks({
  notes,
  onSelect,
}: {
  readonly notes: readonly VaultNote[]
  readonly onSelect: (note: VaultNote) => void
}): ReactElement {
  return (
    <aside className="panel" aria-label="Backlinks">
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
    </aside>
  )
}
