import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

export type FormatAction = 'bold' | 'italic' | 'code' | 'heading' | 'bullet' | 'task'

const MARKERS = { bold: '**', italic: '*', code: '`' } as const
const PREFIXES = { heading: '# ', bullet: '- ', task: '- [ ] ' } as const

const BLOCK_PREFIXES = [
  '- [ ] ',
  '- [x] ',
  '- [X] ',
  '###### ',
  '##### ',
  '#### ',
  '### ',
  '## ',
  '# ',
  '- ',
  '* ',
  '+ ',
]

export function toggleWrap(text: string, marker: string): string {
  const wrapped =
    text.length >= marker.length * 2 && text.startsWith(marker) && text.endsWith(marker)

  const isLongerMarker = marker === '*' && text.startsWith('**') && text.endsWith('**')

  if (wrapped && !isLongerMarker) return text.slice(marker.length, text.length - marker.length)
  return `${marker}${text}${marker}`
}

export function togglePrefix(lineText: string, prefix: string): string {
  const existing = BLOCK_PREFIXES.find((candidate) => lineText.startsWith(candidate)) ?? ''
  const rest = lineText.slice(existing.length)
  return existing === prefix ? rest : `${prefix}${rest}`
}

function applyWrap(view: EditorView, marker: string): void {
  view.dispatch(
    view.state.changeByRange((range) => {
      const text = view.state.sliceDoc(range.from, range.to)
      const next = toggleWrap(text, marker)
      const added = next.length > text.length

      const start = range.from + (added ? marker.length : 0)
      const length = added ? text.length : next.length
      return {
        changes: { from: range.from, to: range.to, insert: next },
        range: EditorSelection.range(start, start + length),
      }
    }),
  )
}

function applyPrefix(view: EditorView, prefix: string): void {
  const { state } = view
  const { head } = state.selection.main
  const line = state.doc.lineAt(head)
  const next = togglePrefix(line.text, prefix)
  const shift = next.length - line.text.length

  const anchor = Math.min(Math.max(head + shift, line.from), line.from + next.length)

  view.dispatch({
    changes: { from: line.from, to: line.to, insert: next },
    selection: { anchor },
  })
}

export function applyFormat(view: EditorView, action: FormatAction): void {
  if (action === 'bold' || action === 'italic' || action === 'code') {
    applyWrap(view, MARKERS[action])
  } else {
    applyPrefix(view, PREFIXES[action])
  }
  view.focus()
}
