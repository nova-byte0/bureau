import type { ReactElement } from 'react'
import type { VaultNote } from '../shared/types'

/**
 * The notes in the vault.
 *
 * Shell chrome rather than a panel: a panel says something about the note you
 * are looking at, and this says what there is. It lives beside App.tsx for the
 * same reason — it is part of the frame, not part of a feature.
 */
export function NoteList({
  notes,
  selected,
  onSelect,
  onDelete,
  emptyMessage = 'No notes yet',
}: {
  readonly notes: readonly VaultNote[]
  readonly selected: VaultNote | null
  readonly onSelect: (note: VaultNote) => void
  /** Absent where deleting makes no sense. Present, it appears on hover. */
  readonly onDelete?: (note: VaultNote) => void
  readonly emptyMessage?: string
}): ReactElement {
  if (notes.length === 0) return <p className="sidebar__empty">{emptyMessage}</p>

  return (
    <ul className="note-list">
      {notes.map((note) => {
        const slash = note.relativePath.lastIndexOf('/')
        return (
          <li key={note.path} className="note-row">
            <button
              type="button"
              className={note.path === selected?.path ? 'note note--selected' : 'note'}
              onClick={() => {
                onSelect(note)
              }}
              title={note.relativePath}
            >
              <span className="note__title">{note.title}</span>
              {slash > 0 && (
                <span className="note__folder">{note.relativePath.slice(0, slash)}</span>
              )}
            </button>
            {onDelete !== undefined && (
              <button
                type="button"
                className="note__delete"
                aria-label={`Delete ${note.title}`}
                title="Delete note"
                onClick={() => {
                  onDelete(note)
                }}
              >
                ×
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
