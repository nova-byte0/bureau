import type { ReactElement } from 'react'
import type { VaultNote } from '../../shared/types'

/**
 * What links here.
 *
 * The inverse of the link map, computed in main and never stored. This is what
 * makes a vault feel connected rather than like a pile of files.
 *
 * It used to be the only place the app told you something you did not type,
 * and it used to be the whole of this column. It is now the lower half: the
 * column was mostly empty in use, which is the first thing a day of actual
 * use has ever said about this app, and `Noticed` sits above it.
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
