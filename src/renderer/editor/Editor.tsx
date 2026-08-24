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

const bureauTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--ink)',
    backgroundColor: 'transparent',
    border: '1px solid transparent',
  },
  '&.cm-focused': { outline: 'none', borderColor: 'var(--rule)' },
  '.cm-scroller': {
    fontFamily: "ui-serif, Georgia, 'Times New Roman', serif",
    fontSize: '1.02rem',
    lineHeight: '1.7',
    overflow: 'auto',
  },
  '.cm-content': {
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
  readonly onAttach: StoreAttachment
  readonly noteRelativePath: string
  readonly viewRef: RefObject<EditorView | null>
  readonly wiki: WikiLinkContext
  readonly startLine?: number
  readonly editedAt: number | null
}): ReactElement {
  const host = useRef<HTMLDivElement | null>(null)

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

  useEffect(() => {
    viewRef.current?.dispatch({ effects: setEditedAt.of(editedAt) })
  }, [editedAt, viewRef])

  return <div className="editor" ref={host} />
}

export function jumpToLine(view: EditorView, line: number): void {
  const clamped = Math.min(Math.max(line, 1), view.state.doc.lines)
  const at = view.state.doc.line(clamped)
  view.dispatch({
    selection: { anchor: at.from },
    effects: EditorView.scrollIntoView(at.from, { y: 'center' }),
  })
  view.focus()
}
