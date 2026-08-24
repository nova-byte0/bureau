import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { VaultNote } from '../shared/types'
import type { FormatAction } from './editor/format'
import { labelWithKey } from './commands'

export type SaveState = 'clean' | 'pending' | 'failed'

export interface DraftControls {
  readonly present: boolean
  readonly onCopy: () => boolean
}

export interface RenameControls {
  readonly active: boolean
  readonly draft: string
  readonly failed: boolean
  readonly onStart: () => void
  readonly onChange: (value: string) => void
  readonly onCommit: () => void
  readonly onCancel: () => void
}

const FORMAT_BUTTONS: readonly {
  readonly action: FormatAction
  readonly label: string
  readonly glyph: string
  readonly command?: string
}[] = [
  { action: 'heading', label: 'Heading', glyph: 'H' },
  { action: 'bold', label: 'Bold', glyph: 'B', command: 'format.bold' },
  { action: 'italic', label: 'Italic', glyph: 'I', command: 'format.italic' },
  { action: 'code', label: 'Code', glyph: '</>' },
  { action: 'bullet', label: 'Bullet list', glyph: '•' },
  { action: 'task', label: 'Task', glyph: '☑' },
]

function PaperclipIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path
        d="M10.5 4.5 5.9 9.1a1.6 1.6 0 0 0 2.2 2.2l4.8-4.8a3 3 0 0 0-4.2-4.2L3.6 7.4a4.4 4.4 0 0 0 6.2 6.2l4-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="square"
      />
    </svg>
  )
}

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

export interface TrailControls {
  readonly canBack: boolean
  readonly canForward: boolean
  readonly onBack: () => void
  readonly onForward: () => void
}

export interface ViewToggles {
  readonly today: boolean
  readonly mail: boolean
  readonly graph: boolean
  readonly onToday: () => void
  readonly onMail: () => void
  readonly onGraph: () => void
}

export function TopBar({
  note,
  sidebarVisible,
  onToggleSidebar,
  rename,
  saveState,
  draft,
  keys,
  onFormat,
  onAttach,
  views,
  trail,
}: {
  readonly note: VaultNote | null
  readonly sidebarVisible: boolean
  readonly onToggleSidebar: () => void
  readonly rename: RenameControls
  readonly saveState: SaveState
  readonly draft: DraftControls
  readonly keys: Readonly<Record<string, string>>
  readonly onFormat: (action: FormatAction) => void
  readonly onAttach: () => void
  readonly views: ViewToggles
  readonly trail: TrailControls
}): ReactElement {
  return (
    <header className="bar">
      <button
        type="button"
        className="icon-button"
        onClick={onToggleSidebar}
        aria-expanded={sidebarVisible}
        aria-controls="notes-sidebar"
        aria-label={sidebarVisible ? 'Hide notes' : 'Show notes'}
      >
        <HamburgerIcon />
      </button>

      <span className="bar__trail">
        <button
          type="button"
          className="tool"
          disabled={!trail.canBack}
          aria-label="Back"
          title={labelWithKey('Back', keys['note.back'])}
          onClick={trail.onBack}
        >
          ‹
        </button>
        <button
          type="button"
          className="tool"
          disabled={!trail.canForward}
          aria-label="Forward"
          title={labelWithKey('Forward', keys['note.forward'])}
          onClick={trail.onForward}
        >
          ›
        </button>
      </span>

      {note !== null && (
        <span className="bar__tools">
          {FORMAT_BUTTONS.map((button) => (
            <button
              key={button.action}
              type="button"
              className="tool"
              aria-label={button.label}
              title={labelWithKey(
                button.label,
                button.command === undefined ? '' : keys[button.command],
              )}
              onMouseDown={(event) => {
                event.preventDefault()
              }}
              onClick={() => {
                onFormat(button.action)
              }}
            >
              {button.glyph}
            </button>
          ))}
          {/*
           * Paste and drop both work and neither is visible, which is the
           * mistake this project has made four times over. A picture is the
           * one thing in a note you cannot type, so it gets the one control
           * here that is not formatting.
           */}
          <button
            type="button"
            className="tool"
            aria-label="Attach a file"
            title="Attach a file — or paste or drop one"
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={onAttach}
          >
            <PaperclipIcon />
          </button>
          {/*
           * Only when there is one. A button offering to copy a draft that is
           * not there would be a promise the note cannot keep — and it is the
           * only visible way to the clipboard, so it has to mean it.
           */}
          {draft.present && <CopyDraftButton onCopy={draft.onCopy} />}
        </span>
      )}

      {note !== null && rename.active ? (
        <input
          className={rename.failed ? 'bar__rename bar__rename--failed' : 'bar__rename'}
          value={rename.draft}
          autoFocus
          spellCheck={false}
          aria-label="Note name"
          aria-invalid={rename.failed}
          onChange={(event) => {
            rename.onChange(event.target.value)
          }}
          onBlur={rename.onCancel}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              rename.onCommit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              rename.onCancel()
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="bar__title"
          disabled={note === null}
          title={note === null ? undefined : 'Double-click to rename'}
          onDoubleClick={rename.onStart}
          onContextMenu={(event) => {
            event.preventDefault()
            rename.onStart()
          }}
        >
          {note?.title ?? 'Bureau'}
        </button>
      )}

      <span className="bar__right">
        <span className="bar__views">
          <button
            type="button"
            className={views.today ? 'tool tool--on' : 'tool'}
            aria-pressed={views.today}
            title={labelWithKey('Today', keys['today.open'])}
            onClick={views.onToday}
          >
            Today
          </button>
          <button
            type="button"
            className={views.mail ? 'tool tool--on' : 'tool'}
            aria-pressed={views.mail}
            title={labelWithKey('Mail', keys['mail.open'])}
            onClick={views.onMail}
          >
            Mail
          </button>
          <button
            type="button"
            className={views.graph ? 'tool tool--on' : 'tool'}
            aria-pressed={views.graph}
            title={labelWithKey('Graph of the vault', keys['graph.toggle'])}
            onClick={views.onGraph}
          >
            Graph
          </button>
        </span>
        {note !== null && saveState === 'pending' && <span className="bar__save">Saving…</span>}
        {note !== null && saveState === 'clean' && <span className="bar__save">Saved</span>}
        {saveState === 'failed' && <span className="bar__save bar__save--failed">Not saved</span>}
      </span>
    </header>
  )
}

function CopyDraftButton({ onCopy }: { readonly onCopy: () => boolean }): ReactElement {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => {
      setCopied(false)
    }, 1600)
    return () => {
      window.clearTimeout(timer)
    }
  }, [copied])

  return (
    <button
      type="button"
      className={copied ? 'tool tool--wide tool--done' : 'tool tool--wide'}
      title="Copy the draft reply. Bureau cannot send it for you."
      onMouseDown={(event) => {
        event.preventDefault()
      }}
      onClick={() => {
        setCopied(onCopy())
      }}
    >
      {copied ? 'Copied' : 'Copy draft'}
    </button>
  )
}
