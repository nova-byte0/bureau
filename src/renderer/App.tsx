import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { AppConfig, VaultNote } from '../shared/types'

function HamburgerIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        d="M2 4h12M2 8h12M2 12h12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * First run. A suggestion with one button, not an empty picker — capture
 * everything cannot begin with a filesystem decision.
 */
function FirstRun({
  suggested,
  onAccept,
  onChoose,
}: {
  readonly suggested: string | null
  readonly onAccept: () => void
  readonly onChoose: () => void
}): ReactElement {
  return (
    <main className="shell">
      <h1 className="wordmark">Bureau</h1>
      <p className="tagline">You dump; it organises.</p>
      <div className="first-run">
        <p className="first-run__lead">Your notes will be markdown files in a folder you own.</p>
        <p className="first-run__path">
          <code>{suggested ?? '…'}</code>
        </p>
        <div className="first-run__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={onAccept}
            disabled={suggested === null}
          >
            Use this folder
          </button>
          <button type="button" className="button" onClick={onChoose}>
            Choose another…
          </button>
        </div>
      </div>
    </main>
  )
}

function NoteList({
  notes,
  selected,
  onSelect,
}: {
  readonly notes: readonly VaultNote[]
  readonly selected: VaultNote | null
  readonly onSelect: (note: VaultNote) => void
}): ReactElement {
  if (notes.length === 0) return <p className="sidebar__empty">No notes yet</p>

  return (
    <ul className="note-list">
      {notes.map((note) => {
        const slash = note.relativePath.lastIndexOf('/')
        return (
          <li key={note.path}>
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
          </li>
        )
      })}
    </ul>
  )
}

export function App(): ReactElement {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [suggested, setSuggested] = useState<string | null>(null)
  const [notes, setNotes] = useState<readonly VaultNote[]>([])
  const [selected, setSelected] = useState<VaultNote | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      const [nextConfig, nextSuggested] = await Promise.all([
        window.bureau.getConfig(),
        window.bureau.getSuggestedVault(),
      ])
      if (cancelled) return
      setConfig(nextConfig)
      setSuggested(nextSuggested)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const vaultPath = config?.vaultPath ?? null

  useEffect(() => {
    if (vaultPath === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const found = await window.bureau.listNotes()
      if (!cancelled) setNotes(found)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [vaultPath])

  if (config === null) {
    return (
      <main className="shell">
        <p className="status">Reading settings…</p>
      </main>
    )
  }

  if (config.vaultPath === null) {
    return (
      <FirstRun
        suggested={suggested}
        onAccept={() => {
          void window.bureau.acceptSuggestedVault().then(setConfig)
        }}
        onChoose={() => {
          void window.bureau.chooseVault().then(setConfig)
        }}
      />
    )
  }

  const sidebarVisible = config.sidebarVisible

  return (
    <div className="app">
      <header className="bar">
        <button
          type="button"
          className="icon-button"
          onClick={() => {
            const next = !sidebarVisible
            setConfig({ ...config, sidebarVisible: next })
            void window.bureau.setSidebarVisible(next)
          }}
          aria-expanded={sidebarVisible}
          aria-controls="notes-sidebar"
          aria-label={sidebarVisible ? 'Hide notes' : 'Show notes'}
        >
          <HamburgerIcon />
        </button>
        <span className="bar__title">Bureau</span>
        <span className="bar__count">
          {notes.length} {notes.length === 1 ? 'note' : 'notes'}
        </span>
      </header>

      <div className="body">
        {sidebarVisible && (
          <nav id="notes-sidebar" className="sidebar" aria-label="Notes">
            <div className="sidebar__scroll">
              <NoteList notes={notes} selected={selected} onSelect={setSelected} />
            </div>
            <p className="sidebar__vault" title={config.vaultPath}>
              {config.vaultPath}
            </p>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => {
                void window.bureau.chooseVault().then(setConfig)
              }}
            >
              Change folder…
            </button>
          </nav>
        )}

        <section className="main">
          {selected === null ? (
            <p className="status">
              {notes.length === 0
                ? 'This vault is empty. Nothing has been written here yet.'
                : 'Select a note.'}
            </p>
          ) : (
            <article className="note-view">
              <h2 className="note-view__title">{selected.title}</h2>
              <p className="note-view__path">
                <code>{selected.relativePath}</code>
              </p>
            </article>
          )}
        </section>
      </div>
    </div>
  )
}
