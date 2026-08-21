import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

/**
 * The handful of formatting actions a toolbar offers.
 *
 * Live preview is meant to make a toolbar mostly unnecessary — you can just
 * type the markdown. It earns its place the same way the New note button did:
 * you cannot use a convention you have not been shown.
 *
 * The text transformations are separated from the editor so they can be tested
 * as strings, which is all they really are.
 */

export type FormatAction = 'bold' | 'italic' | 'code' | 'heading' | 'bullet' | 'task'

const MARKERS = { bold: '**', italic: '*', code: '`' } as const
const PREFIXES = { heading: '# ', bullet: '- ', task: '- [ ] ' } as const

/** Every block prefix we know how to take off again. Longest first. */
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

/** Add the marker around the text, or take it off if it is already there. */
export function toggleWrap(text: string, marker: string): string {
  const wrapped =
    text.length >= marker.length * 2 && text.startsWith(marker) && text.endsWith(marker)

  // `**bold**` is not italic text. Peeling one asterisk off each end would
  // quietly turn bold into italic rather than making it bold and italic.
  const isLongerMarker = marker === '*' && text.startsWith('**') && text.endsWith('**')

  if (wrapped && !isLongerMarker) return text.slice(marker.length, text.length - marker.length)
  return `${marker}${text}${marker}`
}

/**
 * Swap whatever block prefix a line has for this one, or remove it if the line
 * already has exactly this one. A bulleted line becomes a heading rather than a
 * bulleted heading.
 */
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

      // Keep the words selected, not the markers. With no selection at all this
      // leaves the cursor between the two markers, ready to type.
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

  // Move the cursor by however much the prefix grew or shrank, so it stays
  // next to the same word rather than jumping to the end of the line.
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
