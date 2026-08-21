import type { ReactElement, ReactNode } from 'react'

/**
 * The left column, and what it is currently showing.
 *
 * Ways of looking at the same vault rather than separate surfaces for each:
 * what is there, and what says a word. They are all lists of notes, so they
 * share a column. Tags and unwritten links join them as they are built.
 */
export type SidebarMode = 'notes' | 'search'

const MODES: readonly { readonly mode: SidebarMode; readonly label: string }[] = [
  { mode: 'notes', label: 'Notes' },
  { mode: 'search', label: 'Search' },
]

export function Sidebar({
  mode,
  onMode,
  vaultPath,
  onNewNote,
  onChangeVault,
  children,
}: {
  readonly mode: SidebarMode
  readonly onMode: (mode: SidebarMode) => void
  readonly vaultPath: string
  readonly onNewNote: () => void
  readonly onChangeVault: () => void
  readonly children: ReactNode
}): ReactElement {
  return (
    <nav id="notes-sidebar" className="sidebar" aria-label="Notes">
      <button type="button" className="new-note" onClick={onNewNote} title="New note (Ctrl N)">
        <span aria-hidden="true">+</span> New note
      </button>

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

      <p className="sidebar__vault" title={vaultPath}>
        {vaultPath}
      </p>
      <button type="button" className="button button--quiet" onClick={onChangeVault}>
        Change folder…
      </button>
    </nav>
  )
}
