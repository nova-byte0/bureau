import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { VaultNote } from '../shared/types'
import type { FormatAction } from './editor/format'
import { labelWithKey } from './commands'

/** Whether what you have typed is on disk yet. */
export type SaveState = 'clean' | 'pending' | 'failed'

/**
 * Whether the open note holds a draft reply, and how to put it on the
 * clipboard. The copy says whether it found anything, which is what lets the
 * button confirm rather than leaving you wondering.
 */
export interface DraftControls {
  readonly present: boolean
  readonly onCopy: () => boolean
}

/** Renaming is a small state machine, so it travels as one thing. */
export interface RenameControls {
  readonly active: boolean
  readonly draft: string
  readonly failed: boolean
  readonly onStart: () => void
  readonly onChange: (value: string) => void
  readonly onCommit: () => void
  readonly onCancel: () => void
}

/**
 * The keys are on the buttons because a hotkey nobody can see is not a hotkey.
 *
 * Named by command rather than spelled out, because the keys can be changed
 * now and a tooltip that still says Ctrl B after you have moved it is worse
 * than one that says nothing.
 */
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

/**
 * A paperclip, drawn rather than typed. The glyph U+1F4CE is an emoji on
 * Windows and arrives in colour, which is the one thing in this bar that would
 * not be made of the palette.
 */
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

/**
 * The two screens that take the place of the editor.
 *
 * They get buttons because the graph did not: it has been reachable only by
 * Ctrl-G and the palette since M2, which is the mechanism-nobody-can-see
 * mistake sitting in plain sight. Today would have repeated it.
 */
/**
 * Back and forward, which is navigation rather than a view.
 *
 * Both buttons are always drawn and disabled when there is nowhere to go,
 * rather than appearing when they become useful: a control that comes and goes
 * is one you cannot learn the position of, and these are the two you reach for
 * without looking.
 */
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

/**
 * The app bar: the sidebar toggle, the formatting you would otherwise have to
 * have memorised, the note's name, and whether it is saved.
 *
 * Presentation only. Every button reaches something the App decided.
 */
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
  /** Every command's key as it reads now, by id, so no tooltip can lie. */
  readonly keys: Readonly<Record<string, string>>
  readonly onFormat: (action: FormatAction) => void
  /** Pick a file and put it in the note. See the paperclip below. */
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
                // Keep focus in the editor, so the selection the button is
                // about to act on is still there when it acts.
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

/**
 * Copy the draft, and say that it did.
 *
 * The word changes for a moment rather than a toast appearing somewhere else:
 * you are looking at the button, so the answer belongs on the button.
 */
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
        // Keep the focus in the editor, so the draft being copied is the one
        // on the screen rather than whatever was open before.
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
