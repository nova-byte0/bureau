import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

export type StoreAttachment = (name: string, bytes: Uint8Array) => Promise<string | null>

export function filesIn(transfer: { readonly files: ArrayLike<File> } | null): readonly File[] {
  if (transfer === null) return []
  return Array.from(transfer.files)
}

export interface Insertion {
  readonly from: number
  readonly insert: string
  readonly anchor: number
}

export interface Surroundings {
  readonly before: string
  readonly after: string
}

export function insertion(
  docLength: number,
  at: number,
  markdown: string,
  around: Surroundings = { before: '', after: '' },
  count = 1,
): Insertion {
  const draws = markdown.startsWith('!')
  const opensLine = !draws || around.before.trim() === ''
  const closesLine = count === 1 && (!draws || around.after.trim() === '')

  const insert = `${opensLine ? '' : '\n'}${markdown}${closesLine ? '' : '\n'}`
  const from = Math.min(Math.max(at, 0), docLength)
  return { from, insert, anchor: from + insert.length }
}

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

export function attachments(store: () => StoreAttachment): Extension {
  const take = (view: EditorView, files: readonly File[], at: number): boolean => {
    void (async (): Promise<void> => {
      let pos = at
      for (const file of files) {
        const markdown = await store()(file.name, new Uint8Array(await file.arrayBuffer()))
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
