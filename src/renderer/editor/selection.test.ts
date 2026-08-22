import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { touchesSelection } from './selection'

/** A document with the cursor, or a range, put where the test wants it. */
function stateWith(doc: string, anchor: number, head = anchor): EditorState {
  return EditorState.create({ doc, selection: { anchor, head } })
}

describe('touchesSelection', () => {
  it('is true for a cursor inside the span', () => {
    expect(touchesSelection(stateWith('hello world', 3), 0, 5)).toBe(true)
  })

  it('is false for a cursor well outside it', () => {
    expect(touchesSelection(stateWith('hello world', 9), 0, 5)).toBe(false)
  })

  it('counts both edges, which is the whole point of the name', () => {
    expect(touchesSelection(stateWith('hello world', 0), 0, 5)).toBe(true)
    expect(touchesSelection(stateWith('hello world', 5), 0, 5)).toBe(true)
  })

  it('is true for a range that only overlaps the span', () => {
    expect(touchesSelection(stateWith('hello world', 4, 9), 0, 5)).toBe(true)
  })

  it('is false for a range that stops one short of it', () => {
    expect(touchesSelection(stateWith('hello world', 7, 9), 0, 5)).toBe(false)
  })
})
