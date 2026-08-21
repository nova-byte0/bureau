import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { AppConfig, VaultNote } from '../shared/types'
import type { Command } from './commands'
import { formatHotkey, hotkeyMatches } from './commands'
import type { EditorView } from '@codemirror/view'
import { Editor } from './editor/Editor'
import type { FormatAction } from './editor/format'
import { applyFormat } from './editor/format'
import type { WikiLinkContext } from './editor/wikilink'
import { Backlinks } from './panels/Backlinks'
import { Overlay } from './overlays/Overlay'
import type { OverlayItem } from './overlays/Overlay'

type SaveState = 'clean' | 'pending' | 'failed'
type OpenOverlay = 'palette' | 'switcher' | null

function commandItems(commands: readonly Command[]): OverlayItem[] {
  return commands.map((command) => ({
    id: command.id,
    label: command.label,
    hint: command.hotkey === undefined ? undefined : formatHotkey(command.hotkey),
  }))
}

const FORMAT_BUTTONS: readonly {
  readonly action: FormatAction
  readonly label: string
  readonly glyph: string
}[] = [
  { action: 'heading', label: 'Heading', glyph: 'H' },
  { action: 'bold', label: 'Bold', glyph: 'B' },
  { action: 'italic', label: 'Italic', glyph: 'I' },
  { action: 'code', label: 'Code', glyph: '</>' },
  { action: 'bullet', label: 'Bullet list', glyph: '•' },
  { action: 'task', label: 'Task', glyph: '☑' },
]

/** The filename without folder or extension — what a rename actually edits. */
function fileStem(relativePath: string): string {
  const name = relativePath.slice(relativePath.lastIndexOf('/') + 1)
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name
}

function noteItems(notes: readonly VaultNote[]): OverlayItem[] {
  return notes.map((note) => ({
    id: note.path,
    label: note.title,
    hint: note.relativePath,
  }))
}

const SAVE_DEBOUNCE_MS = 500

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
  // Where every `[[name]]` points, decided by main, which owns the index.
  const [linkTargets, setLinkTargets] = useState<Readonly<Record<string, string>>>({})
  const [selected, setSelected] = useState<VaultNote | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('clean')
  // Bumped when the open note changed on disk, to force a fresh read and a
  // fresh editor rather than leaving a buffer that disagrees with the file.
  const [reloadToken, setReloadToken] = useState(0)
  const [overlay, setOverlay] = useState<OpenOverlay>(null)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [renameFailed, setRenameFailed] = useState(false)
  const [backlinks, setBacklinks] = useState<readonly VaultNote[]>([])

  // What has been typed but not yet written, and the timer that will write it.
  const pending = useRef<{ path: string; text: string } | null>(null)
  const timer = useRef<number | null>(null)
  const editorView = useRef<EditorView | null>(null)

  /** Write anything outstanding now, rather than when the timer says so. */
  const flush = useCallback(async (): Promise<void> => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const outstanding = pending.current
    if (outstanding === null) return
    pending.current = null
    const written = await window.bureau.writeNote(outstanding.path, outstanding.text)
    setSaveState(written ? 'clean' : 'failed')
  }, [])

  const handleChange = useCallback(
    (next: string): void => {
      if (selected === null) return
      pending.current = { path: selected.path, text: next }
      setSaveState('pending')
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        void flush()
      }, SAVE_DEBOUNCE_MS)
    },
    [selected, flush],
  )

  /** Opening a different note writes the current one first, or edits are lost. */
  const selectNote = useCallback(
    (note: VaultNote): void => {
      if (note.path === selected?.path) return
      void flush().then(() => {
        setText(null)
        setSelected(note)
      })
    },
    [selected, flush],
  )

  const startRename = useCallback((): void => {
    if (selected === null) return
    // Seeded with the filename, not the shown title: renaming changes the file,
    // and a note whose title comes from a heading would otherwise show one
    // thing and rename another.
    setDraftName(fileStem(selected.relativePath))
    setRenameFailed(false)
    setRenaming(true)
  }, [selected])

  const cancelRename = useCallback((): void => {
    setRenaming(false)
    setRenameFailed(false)
  }, [])

  const commitRename = useCallback((): void => {
    if (selected === null) return
    const run = async (): Promise<void> => {
      const renamed = await window.bureau.renameNote(selected.path, draftName)
      if (renamed === null) {
        // Name taken, or nothing usable typed. Stay open so it can be fixed.
        setRenameFailed(true)
        return
      }
      setSelected(renamed)
      setRenaming(false)
      setRenameFailed(false)
    }
    void run()
  }, [selected, draftName])

  /**
   * Follow a `[[link]]`: open the note it means, or write it.
   *
   * An unresolved link is not a broken one. Clicking it is how a note you had
   * only referred to starts existing, which is the same "no decision at capture
   * time" as the New note button — you already said what it is called.
   */
  const followWikiLink = useCallback(
    (target: string): void => {
      const run = async (): Promise<void> => {
        await flush()

        const existing = linkTargets[target.trim().toLowerCase()]
        const open = existing === undefined ? undefined : notes.find((n) => n.path === existing)
        if (open !== undefined) {
          setText(null)
          setSelected(open)
          return
        }

        const created = await window.bureau.createNote(target)
        if (created === null) return
        setText(null)
        setSelected(created)
      }
      void run()
    },
    [flush, linkTargets, notes],
  )

  const wiki = useMemo<WikiLinkContext>(
    () => ({
      isResolved: (target) => linkTargets[target.trim().toLowerCase()] !== undefined,
      follow: followWikiLink,
      titles: () => notes.map((note) => note.title),
    }),
    [linkTargets, followWikiLink, notes],
  )

  const toggleBacklinks = useCallback((): void => {
    if (config === null) return
    const next = !config.backlinksVisible
    setConfig({ ...config, backlinksVisible: next })
    void window.bureau.setBacklinksVisible(next)
  }, [config])

  const toggleSidebar = useCallback((): void => {
    if (config === null) return
    const next = !config.sidebarVisible
    setConfig({ ...config, sidebarVisible: next })
    void window.bureau.setSidebarVisible(next)
  }, [config])

  /**
   * Capture is one keystroke and no decision: no name is asked for and no
   * folder is chosen. The note titles itself once you write a heading in it.
   */
  const newNote = useCallback((): void => {
    const run = async (): Promise<void> => {
      await flush()
      const created = await window.bureau.createNote()
      if (created === null) return
      setText(null)
      setSelected(created)
    }
    void run()
  }, [flush])

  /** Today's note, whether or not it exists yet. The default home for anything. */
  const openToday = useCallback((): void => {
    const run = async (): Promise<void> => {
      await flush()
      const today = await window.bureau.openDailyNote()
      if (today === null) return
      setText(null)
      setSelected(today)
    }
    void run()
  }, [flush])

  const commands = useMemo<readonly Command[]>(
    () => [
      { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: newNote },
      {
        id: 'note.daily',
        label: "Today's note",
        hotkey: { key: 'd', ctrl: true },
        run: openToday,
      },
      {
        id: 'note.open',
        label: 'Open note…',
        hotkey: { key: 'o', ctrl: true },
        run: () => {
          setOverlay('switcher')
        },
      },
      {
        id: 'palette.open',
        label: 'Command palette',
        hotkey: { key: 'p', ctrl: true },
        run: () => {
          setOverlay('palette')
        },
      },
      {
        id: 'backlinks.toggle',
        label: 'Toggle backlinks panel',
        hotkey: { key: 'b', ctrl: true, shift: true },
        run: toggleBacklinks,
      },
      {
        id: 'sidebar.toggle',
        label: 'Toggle notes sidebar',
        hotkey: { key: 'b', ctrl: true },
        run: toggleSidebar,
      },
      {
        id: 'vault.change',
        label: 'Change vault folder…',
        run: () => {
          void window.bureau.chooseVault().then(setConfig)
        },
      },
    ],
    [newNote, openToday, toggleSidebar, toggleBacklinks],
  )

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
      const snapshot = await window.bureau.getVault()
      if (cancelled) return
      setNotes(snapshot.notes)
      setLinkTargets(snapshot.linkTargets)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [vaultPath])

  useEffect(() => {
    if (selected === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const contents = await window.bureau.readNote(selected.path)
      if (!cancelled) setText(contents ?? '')
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [selected, reloadToken])

  /**
   * The file on disk is the truth.
   *
   * If the note you have open is edited outside the app, what is on screen is
   * out of date, so anything unwritten is dropped and the file is read again.
   * That is the rule stated plainly: where the app and the file disagree, the
   * file is right and the app reloads.
   */
  useEffect(() => {
    return window.bureau.onVaultChanged((change) => {
      setNotes(change.notes)
      setLinkTargets(change.linkTargets)
      if (selected === null) return

      if (change.removed.includes(selected.path)) {
        pending.current = null
        setSelected(null)
        setText(null)
        return
      }

      if (change.touched.includes(selected.path)) {
        pending.current = null
        setSaveState('clean')
        setReloadToken((token) => token + 1)
      }
    })
  }, [selected])

  useEffect(() => {
    if (selected === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const found = await window.bureau.getBacklinks(selected.path)
      if (!cancelled) setBacklinks(found)
    }
    void load()
    return () => {
      cancelled = true
    }
    // notes is in here because a link written in another note changes this
    // answer without this note being touched at all.
  }, [selected, notes])

  // Losing focus or the page being torn down are good moments to stop holding
  // unwritten text; quitting is handled by main asking us directly, below.
  useEffect(() => {
    const leave = (): void => {
      void flush()
    }
    window.addEventListener('blur', leave)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('blur', leave)
      window.removeEventListener('pagehide', leave)
    }
  }, [flush])

  useEffect(() => {
    return window.bureau.onFlushRequested(() => {
      void flush().finally(() => {
        window.bureau.reportFlushed()
      })
    })
  }, [flush])

  // Capture phase, so a binding still works while CodeMirror has the keyboard.
  useEffect(() => {
    if (vaultPath === null) return

    const onKeyDown = (event: KeyboardEvent): void => {
      for (const command of commands) {
        if (command.hotkey === undefined) continue
        if (!hotkeyMatches(event, command.hotkey)) continue
        event.preventDefault()
        event.stopPropagation()
        command.run()
        return
      }
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [commands, vaultPath])

  const overlayItems = useMemo<readonly OverlayItem[]>(() => {
    // oxlint follows commands -> newNote -> flush -> pending.current and calls
    // this a ref read during render. It is not: reading an array that holds a
    // function which would later read a ref dereferences nothing. Confirmed by
    // taking flush() out of that chain, which silences the rule on its own.
    // oxlint-disable-next-line react/refs
    if (overlay === 'palette') return commandItems(commands)
    if (overlay === 'switcher') return noteItems(notes)
    return []
  }, [overlay, commands, notes])

  const pickFromOverlay = useCallback(
    (id: string): void => {
      const wasPalette = overlay === 'palette'
      setOverlay(null)
      if (wasPalette) {
        // A command may open the other overlay; that runs after this closes it.
        commands.find((command) => command.id === id)?.run()
        return
      }
      const note = notes.find((entry) => entry.path === id)
      if (note !== undefined) selectNote(note)
    },
    [overlay, commands, notes, selectNote],
  )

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
          onClick={toggleSidebar}
          aria-expanded={sidebarVisible}
          aria-controls="notes-sidebar"
          aria-label={sidebarVisible ? 'Hide notes' : 'Show notes'}
        >
          <HamburgerIcon />
        </button>
        {selected !== null && (
          <span className="bar__tools">
            {FORMAT_BUTTONS.map((button) => (
              <button
                key={button.action}
                type="button"
                className="tool"
                aria-label={button.label}
                title={button.label}
                onMouseDown={(event) => {
                  // Keep focus in the editor, so the selection the button is
                  // about to act on is still there when it acts.
                  event.preventDefault()
                }}
                onClick={() => {
                  const view = editorView.current
                  if (view !== null) applyFormat(view, button.action)
                }}
              >
                {button.glyph}
              </button>
            ))}
          </span>
        )}
        {selected !== null && renaming ? (
          <input
            className={renameFailed ? 'bar__rename bar__rename--failed' : 'bar__rename'}
            value={draftName}
            autoFocus
            spellCheck={false}
            aria-label="Note name"
            aria-invalid={renameFailed}
            onChange={(event) => {
              setDraftName(event.target.value)
              setRenameFailed(false)
            }}
            onBlur={cancelRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitRename()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                cancelRename()
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="bar__title"
            disabled={selected === null}
            title={selected === null ? undefined : 'Double-click to rename'}
            onDoubleClick={startRename}
            onContextMenu={(event) => {
              event.preventDefault()
              startRename()
            }}
          >
            {selected?.title ?? 'Bureau'}
          </button>
        )}
        <span className="bar__right">
          {selected !== null && saveState === 'pending' && (
            <span className="bar__save">Saving…</span>
          )}
          {selected !== null && saveState === 'clean' && <span className="bar__save">Saved</span>}
          {saveState === 'failed' && <span className="bar__save bar__save--failed">Not saved</span>}
        </span>
      </header>

      <div className="body">
        {sidebarVisible && (
          <nav id="notes-sidebar" className="sidebar" aria-label="Notes">
            <button type="button" className="new-note" onClick={newNote} title="New note (Ctrl N)">
              <span aria-hidden="true">+</span> New note
            </button>
            <div className="sidebar__scroll">
              <NoteList notes={notes} selected={selected} onSelect={selectNote} />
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
          ) : text === null ? (
            <p className="status">Opening…</p>
          ) : (
            <Editor
              key={`${selected.path}:${String(reloadToken)}`}
              initialText={text}
              onChange={handleChange}
              onOpenLink={(url) => {
                window.bureau.openExternal(url)
              }}
              viewRef={editorView}
              wiki={wiki}
            />
          )}
        </section>

        {config.backlinksVisible && selected !== null && (
          <Backlinks notes={backlinks} onSelect={selectNote} />
        )}
      </div>

      {overlay !== null && (
        <Overlay
          placeholder={overlay === 'palette' ? 'Type a command…' : 'Open a note…'}
          emptyMessage={overlay === 'palette' ? 'No such command.' : 'No note matches.'}
          items={overlayItems}
          onPick={pickFromOverlay}
          onClose={() => {
            setOverlay(null)
          }}
        />
      )}
    </div>
  )
}
