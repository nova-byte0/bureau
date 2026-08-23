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

/** What is on the line either side of where the attachment is going. */
export interface Surroundings {
  readonly before: string
  readonly after: string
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
 * **A picture is given a line of its own, and that came out of using it.** An
 * editor inserts at the cursor, so pasting a screenshot into a note whose
 * cursor sits at the top — which is where every note opens — produced
 * `![](x.png)# Ideas`: the image and the heading run together on one line, and
 * a picture sharing a line is one live preview will not draw. So a picture
 * pushes anything it would have shared a line with onto the next.
 *
 * A file that is not a picture gets none of that. It is a link with a name on
 * it, and a link belongs in a sentence.
 *
 * Several files in one gesture each end with a newline as well, so a folder of
 * screenshots arrives as a list rather than as one unreadable line.
 */
export function insertion(
  docLength: number,
  at: number,
  markdown: string,
  around: Surroundings = { before: '', after: '' },
  count = 1,
): Insertion {
  // The `!` is what `attachmentMarkdown` writes for a file that draws itself.
  const draws = markdown.startsWith('!')
  const opensLine = !draws || around.before.trim() === ''
  const closesLine = count === 1 && (!draws || around.after.trim() === '')

  const insert = `${opensLine ? '' : '\n'}${markdown}${closesLine ? '' : '\n'}`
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
  const where = Math.min(Math.max(at, 0), view.state.doc.length)
  const line = view.state.doc.lineAt(where)
  const around = {
    before: view.state.doc.sliceString(line.from, where),
    after: view.state.doc.sliceString(where, line.to),
  }

  const { from, insert, anchor } = insertion(view.state.doc.length, where, markdown, around, count)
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
