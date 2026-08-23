import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

/**
 * How the editor gets a file into the vault: hand over a name and the bytes,
 * get back the markdown that refers to it, or null if it could not be written.
 *
 * The window never learns where the file went. Main names it, places it, and
 * writes the link — see `storeAttachment`.
 */
export type StoreAttachment = (name: string, bytes: Uint8Array) => Promise<string | null>

/**
 * The files on a paste or a drop, in the order they arrived.
 *
 * Typed by what it needs rather than as a `DataTransfer`, which is the DOM's
 * name for the same shape: `files` is a list and never was an array. Written
 * this way so the branch that matters — a paste of ordinary text carries no
 * files at all and must be left alone — is one a test can ask about without a
 * browser to build the event in.
 */
export function filesIn(transfer: { readonly files: ArrayLike<File> } | null): readonly File[] {
  if (transfer === null) return []
  return Array.from(transfer.files)
}

/** Where the markdown goes and where the cursor ends up afterwards. */
export interface Insertion {
  readonly from: number
  readonly insert: string
  readonly anchor: number
}

/**
 * The arithmetic of putting an attachment into a note.
 *
 * Clamped against the document because the position was read before the file
 * was written and used after it: in between, you could have typed, and the
 * note could be shorter than it was. A position past the end is not a link a
 * few characters out, it is a thrown exception in the middle of a DOM update
 * where nothing catches it.
 *
 * Several files in one gesture each end with a newline, so a folder of
 * screenshots arrives as a list rather than as one unreadable line. A single
 * file does not, because one picture dropped into a sentence belongs in the
 * sentence.
 */
export function insertion(docLength: number, at: number, markdown: string, count = 1): Insertion {
  const insert = count > 1 ? `${markdown}\n` : markdown
  const from = Math.min(Math.max(at, 0), docLength)
  return { from, insert, anchor: from + insert.length }
}

/**
 * Put the markdown for an attachment into the note and leave the cursor after
 * it. Returns where that is, so several files in one gesture land in order.
 *
 * The three ways in all end here: a paste, a drop, and the paperclip.
 */
export function insertAttachment(
  view: EditorView,
  markdown: string,
  at: number,
  count = 1,
): number {
  const { from, insert, anchor } = insertion(view.state.doc.length, at, markdown, count)
  view.dispatch({ changes: { from, insert }, selection: { anchor } })
  return anchor
}

/**
 * Paste and drop put a file in the vault and a link to it in the note.
 *
 * Both gestures are the same thing with different aim: a paste lands where the
 * cursor is, a drop lands where you dropped it. Neither asks you anything,
 * which is rule one — a screenshot goes in with one gesture and no decision
 * about what it is or where it lives.
 *
 * The store is read through a function rather than captured, because it closes
 * over which note is open and the editor outlives that.
 */
export function attachments(store: () => StoreAttachment): Extension {
  const take = (view: EditorView, files: readonly File[], at: number): boolean => {
    void (async (): Promise<void> => {
      let pos = at
      for (const file of files) {
        const markdown = await store()(file.name, new Uint8Array(await file.arrayBuffer()))
        // Null is a write that did not happen. Nothing is inserted, because a
        // link to a file that is not there is worse than no link at all.
        if (markdown === null) continue
        pos = insertAttachment(view, markdown, pos, files.length)
      }
      view.focus()
    })()

    return true
  }

  return EditorView.domEventHandlers({
    paste: (event, view) => {
      const files = filesIn(event.clipboardData)
      if (files.length === 0) return false
      event.preventDefault()
      return take(view, files, view.state.selection.main.from)
    },
    drop: (event, view) => {
      const files = filesIn(event.dataTransfer)
      if (files.length === 0) return false
      event.preventDefault()
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY })
      return take(view, files, at ?? view.state.selection.main.from)
    },
  })
}
