import type { EditorState } from '@codemirror/state'

/**
 * Is the selection inside, or against the edge of, this span?
 *
 * The one question live preview and wiki links both ask, and the answer they
 * must agree on: a decoration that hides its own syntax has to give it back
 * the moment the cursor arrives, and "arrives" has to include landing on the
 * boundary. Get that wrong by one and the markup you are trying to edit
 * flickers away as you reach it.
 *
 * It lived in both files under two names, `touched` and `touches`.
 */
export function touchesSelection(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from)
}
