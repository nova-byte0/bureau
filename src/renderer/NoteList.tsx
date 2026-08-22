import { useState } from 'react'
import type { ReactElement } from 'react'
import type { VaultNote } from '../shared/types'
import type { TreeRow } from './note-tree'

/**
 * The notes in the vault, nested under one another where they say so.
 *
 * Shell chrome rather than a panel: a panel says something about the note you
 * are looking at, and this says what there is. It lives beside App.tsx for the
 * same reason — it is part of the frame, not part of a feature.
 *
 * Dragging one note onto another nests it. The gesture is a drop onto the
 * parent rather than OneNote's drag-to-the-right, because that one means "make
 * this a child of the row above" and this list has no row above worth speaking
 * of: it is sorted, not arranged by hand, so what is above a note depends on
 * its name. Dropping on the one you mean says which one you mean.
 */
export function NoteList({
  rows,
  selected,
  onSelect,
  onDelete,
  onNest,
  canNest,
  emptyMessage = 'No notes yet',
}: {
  readonly rows: readonly TreeRow[]
  readonly selected: VaultNote | null
  readonly onSelect: (note: VaultNote) => void
  /** Absent where deleting makes no sense. Present, it appears on hover. */
  readonly onDelete?: (note: VaultNote) => void
  /** Absent where nesting makes no sense — a search result is not a place. */
  readonly onNest?: (child: VaultNote, parent: VaultNote | null) => void
  /** Whether this drop would make a loop, asked before it is allowed. */
  readonly canNest?: (childPath: string, parentPath: string) => boolean
  readonly emptyMessage?: string
}): ReactElement {
  // The note being dragged and the row it is currently over. Both are about
  // the gesture in progress and nothing outside this list needs to know.
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)

  if (rows.length === 0) return <p className="sidebar__empty">{emptyMessage}</p>

  const nesting = onNest !== undefined && canNest !== undefined
  const allowed = (parentPath: string): boolean =>
    nesting && dragging !== null && dragging !== parentPath && canNest(dragging, parentPath)

  return (
    <ul
      className="note-list"
      onDragOver={(event) => {
        // The empty space under the list is where a note goes to stop being
        // somebody's child.
        if (dragging !== null) event.preventDefault()
      }}
      onDrop={(event) => {
        if (!nesting || dragging === null) return
        event.preventDefault()
        const child = rows.find((row) => row.note.path === dragging)
        if (child !== undefined) onNest(child.note, null)
        setDragging(null)
        setOver(null)
      }}
    >
      {rows.map((row) => {
        const note = row.note
        const slash = note.relativePath.lastIndexOf('/')
        return (
          <li
            key={note.path}
            className={over === note.path ? 'note-row note-row--over' : 'note-row'}
            // The indent is the nesting, so it is a value rather than a class:
            // there is no sensible number of depth classes to write.
            style={row.depth === 0 ? undefined : { paddingLeft: `${String(row.depth * 0.85)}rem` }}
            draggable={nesting}
            onDragStart={(event) => {
              setDragging(note.path)
              event.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => {
              setDragging(null)
              setOver(null)
            }}
            onDragOver={(event) => {
              if (!allowed(note.path)) return
              // Both, because the list underneath is also a drop target and
              // the innermost one is the one that meant it.
              event.preventDefault()
              event.stopPropagation()
              setOver(note.path)
            }}
            onDragLeave={() => {
              setOver((current) => (current === note.path ? null : current))
            }}
            onDrop={(event) => {
              if (!allowed(note.path) || dragging === null) return
              event.preventDefault()
              event.stopPropagation()
              const child = rows.find((each) => each.note.path === dragging)
              if (child !== undefined && onNest !== undefined) onNest(child.note, note)
              setDragging(null)
              setOver(null)
            }}
          >
            <button
              type="button"
              className={note.path === selected?.path ? 'note note--selected' : 'note'}
              onClick={() => {
                onSelect(note)
              }}
              title={note.relativePath}
            >
              {/* Inside the title, because the button stacks its children and
                  a marker of its own would take a line to itself. */}
              <span className="note__title">
                {row.hasChildren && (
                  <span className="note__has-children" aria-hidden="true">
                    ▸
                  </span>
                )}
                {note.title}
              </span>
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
