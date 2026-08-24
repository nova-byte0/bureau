import { useState } from 'react'
import type { ReactElement } from 'react'
import type { VaultNote } from '../shared/types'
import type { TreeRow } from './note-tree'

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
  readonly onDelete?: (note: VaultNote) => void
  readonly onNest?: (child: VaultNote, parent: VaultNote | null) => void
  readonly canNest?: (childPath: string, parentPath: string) => boolean
  readonly emptyMessage?: string
}): ReactElement {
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
