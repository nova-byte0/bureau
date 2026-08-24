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
      {/*
        The window has no title bar, so this is the top-left corner of it: the
        mark, and somewhere to pick the window up by.
      */}
      <div className="sidebar__top">
        <img className="sidebar__mark" src={icon} alt="" />
        <span className="sidebar__name">Bureau</span>
      </div>

      {/*
        Two ways to start writing, side by side, because they are the same size
        of decision: a note you name, and the one that is already named after
        today. The daily note had a key and a palette entry and nothing you
        could see, which is the rule this project has now broken four times.
      */}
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

      {/*
        The account and the vault folder used to live down here, which meant
        the two things you set up once were permanently in front of the list
        you actually use. They are settings, so they are in Settings.
      */}
      <button type="button" className="sidebar__settings" onClick={onSettings}>
        Settings
      </button>
    </nav>
  )
}
