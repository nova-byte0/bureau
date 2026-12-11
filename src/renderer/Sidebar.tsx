import type { ReactElement, ReactNode } from 'react'
import { labelWithKey } from './commands'
import icon from '../../resources/bureau-icon.svg'

export type SidebarMode = 'notes' | 'search' | 'tags' | 'unwritten'

const MODES: readonly { readonly mode: SidebarMode; readonly label: string }[] = [
  { mode: 'notes', label: 'Notes' },
  { mode: 'search', label: 'Search' },
  { mode: 'tags', label: 'Tags' },
  { mode: 'unwritten', label: 'Unwritten' },
]

export function Sidebar({
  mode,
  onMode,
  onNewNote,
  onDailyNote,
  onSettings,
  keys,
  children,
}: {
  readonly mode: SidebarMode
  readonly onMode: (mode: SidebarMode) => void
  readonly onNewNote: () => void
  readonly onDailyNote: () => void
  readonly onSettings: () => void
  readonly keys: Readonly<Record<string, string>>
  readonly children: ReactNode
}): ReactElement {
  return (
    <nav id="notes-sidebar" className="sidebar" aria-label="Notes">
      <div className="sidebar__top">
        <img className="sidebar__mark" src={icon} alt="" />
        <span className="sidebar__name">Bureau</span>
      </div>

      <div className="starts">
        <button
          type="button"
          className="new-note"
          onClick={onNewNote}
          title={labelWithKey('New note', keys['note.new'])}
        >
          <span aria-hidden="true">+</span> New note
        </button>
        <button
          type="button"
          className="new-note"
          onClick={onDailyNote}
          title={labelWithKey("Today's note", keys['note.daily'])}
        >
          <span aria-hidden="true">▦</span> Today
        </button>
      </div>

      <div className="modes" role="tablist" aria-label="What to show">
        {MODES.map((entry) => (
          <button
            key={entry.mode}
            type="button"
            role="tab"
            aria-selected={entry.mode === mode}
            className={entry.mode === mode ? 'mode mode--on' : 'mode'}
            onClick={() => {
              onMode(entry.mode)
            }}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="sidebar__scroll">{children}</div>

      <button type="button" className="sidebar__settings" onClick={onSettings}>
        Settings
      </button>
    </nav>
  )
}
