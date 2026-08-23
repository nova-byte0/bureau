import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView, drawSelection, keymap } from '@codemirror/view'
import { attachments } from './attach'
import type { StoreAttachment } from './attach'
import { followLinks, livePreview, setEditedAt } from './live-preview'
import type { WikiLinkContext } from './wikilink'
import { wikiLinkSyntax, wikiLinks } from './wikilink'
import { useEffect, useRef } from 'react'
import type { ReactElement, RefObject } from 'react'

/**
 * CodeMirror paints itself with injected <style> elements rather than our
 * stylesheet, which is why the Content-Security-Policy allows inline styles.
 * Colours come from the same custom properties as the rest of the window, so
 * the editor follows the light and dark palettes without knowing about them.
 */
const bureauTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--ink)',
    backgroundColor: 'transparent',
    /*
     * A frame around the surface you are writing on, so it reads as a sheet on
     * the desk rather than as the desk. Held transparent rather than absent, so
     * that gaining it moves nothing by a pixel.
     */
    border: '1px solid transparent',
  },
  /*
   * Faint on purpose: the same hairline every other region here is separated
   * with, and only while the keyboard is in it. A border you notice around the
   * thing you are reading is a border competing with the writing.
   */
  '&.cm-focused': { outline: 'none', borderColor: 'var(--rule)' },
  '.cm-scroller': {
    fontFamily: "ui-serif, Georgia, 'Times New Roman', serif",
    fontSize: '1.02rem',
    lineHeight: '1.7',
    overflow: 'auto',
  },
  '.cm-content': {
    // The tall bottom padding keeps the line you are writing away from the
    // bottom edge of the window instead of pinned to it.
    padding: '0.5rem 0 40vh',
    maxWidth: '42rem',
    caretColor: 'var(--accent)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent)',
    borderLeftWidth: '2px',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--rule)',
  },
})

export function Editor({
  initialText,
  onChange,
  onOpenLink,
  onAttach,
  noteRelativePath,
  viewRef,
  wiki,
  startLine,
  editedAt,
}: {
  readonly initialText: string
  readonly onChange: (text: string) => void
  readonly onOpenLink: (url: string) => void
  /**
   * Where a pasted or dropped file goes. Read through a ref like the rest,
   * because it closes over which note is open and that changes underneath an
   * editor that stays alive.
   */
  readonly onAttach: StoreAttachment
  /**
   * Which note this is, so a link written relative to it can be resolved into
   * a picture. Read once: App remounts this component when a different note is
   * opened, so it cannot change underneath the editor.
   */
  readonly noteRelativePath: string
  /**
   * Handed the live view so the toolbar in the app bar can act on it. A ref
   * rather than a callback: the toolbar reads it when a button is clicked,
   * and nothing needs to re-render when the editor is rebuilt.
   */
  readonly viewRef: RefObject<EditorView | null>
  /**
   * Read through a ref on every use, because the vault changes underneath a
   * note that stays open. Rebuilding the editor to learn about a new note
   * would throw away undo history and the cursor.
   */
  readonly wiki: WikiLinkContext
  /** 1-based. Where a search result wants you to land. */
  readonly startLine?: number
  /**
   * When the file was last written. Null while it is unknown, which is the
   * first moment of every note — the line simply is not drawn until we know.
   */
  readonly editedAt: number | null
}): ReactElement {
  const host = useRef<HTMLDivElement | null>(null)

  // Held in refs on purpose. Once the view exists it owns the document, and
  // the callback may change identity between renders without the editor
  // needing to be torn down and rebuilt. App remounts this component with a
  // key when a different note is opened.
  const openingText = useRef(initialText)
  const openingLine = useRef(startLine)
  const openingEdited = useRef(editedAt)
  const openingNote = useRef(noteRelativePath)
  const notify = useRef(onChange)
  const openLink = useRef(onOpenLink)
  const attach = useRef(onAttach)
  const wikiContext = useRef(wiki)

  useEffect(() => {
    notify.current = onChange
    openLink.current = onOpenLink
    attach.current = onAttach
    wikiContext.current = wiki
  }, [onChange, onOpenLink, onAttach, wiki])

  useEffect(() => {
    const parent = host.current
    if (parent === null) return

    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: openingText.current,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          // The GFM base, so task lists and strikethrough are parsed rather
          // than sitting there as literal text.
          markdown({ base: markdownLanguage, extensions: [wikiLinkSyntax] }),
          livePreview(openingEdited.current, openingNote.current),
          wikiLinks({
            isResolved: (target) => wikiContext.current.isResolved(target),
            follow: (target) => {
              wikiContext.current.follow(target)
            },
            titles: () => wikiContext.current.titles(),
          }),
          followLinks((url) => {
            openLink.current(url)
          }),
          attachments(() => attach.current),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          bureauTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) notify.current(update.state.doc.toString())
          }),
        ],
      }),
    })
    view.focus()
    if (openingLine.current !== undefined) jumpToLine(view, openingLine.current)
    viewRef.current = view

    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [viewRef])

  // Every save moves the modified time, and the editor is alive across saves.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setEditedAt.of(editedAt) })
  }, [editedAt, viewRef])

  return <div className="editor" ref={host} />
}

/**
 * Put the cursor on a line and show it.
 *
 * Used when a search result is in the note already open, where remounting the
 * editor to move the cursor would throw away the undo history for nothing.
 */
export function jumpToLine(view: EditorView, line: number): void {
  const clamped = Math.min(Math.max(line, 1), view.state.doc.lines)
  const at = view.state.doc.line(clamped)
  view.dispatch({
    selection: { anchor: at.from },
    effects: EditorView.scrollIntoView(at.from, { y: 'center' }),
  })
  view.focus()
}
