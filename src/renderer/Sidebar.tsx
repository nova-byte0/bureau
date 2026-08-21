import type { ReactElement, ReactNode } from 'react'
import type { GoogleAccountView, GoogleActionKind } from './google-account'

/**
 * The left column, and what it is currently showing.
 *
 * Four ways of looking at the same vault rather than four surfaces: what is
 * there, what says a word, what is tagged, and what has been referred to but
 * never written. They are all lists, so they share a column.
 */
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
  vaultPath,
  onNewNote,
  onChangeVault,
  google,
  onGoogle,
  children,
}: {
  readonly mode: SidebarMode
  readonly onMode: (mode: SidebarMode) => void
  readonly vaultPath: string
  readonly onNewNote: () => void
  readonly onChangeVault: () => void
  readonly google: GoogleAccountView
  readonly onGoogle: (kind: GoogleActionKind) => void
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

      <div className="sidebar__account">
        <p className="sidebar__account-line">{google.line}</p>
        {google.hint !== null && <p className="sidebar__account-hint">{google.hint}</p>}
        {google.action !== null && (
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              if (google.action !== null) onGoogle(google.action.kind)
            }}
          >
            {google.action.label}
          </button>
        )}
      </div>

      <p className="sidebar__vault" title={vaultPath}>
        {vaultPath}
      </p>
      <button type="button" className="button button--quiet" onClick={onChangeVault}>
        Change folder…
      </button>
    </nav>
  )
}
