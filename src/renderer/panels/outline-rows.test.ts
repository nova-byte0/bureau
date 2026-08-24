import { describe, expect, it } from 'vitest'
import type { Heading } from '../../shared/types'
import { outlineRows } from './outline-rows'

function heading(level: number, text: string, line: number): Heading {
  return { level, text, line }
}

describe('outlineRows', () => {
  it('has nothing to show for a note with no headings', () => {
    expect(outlineRows([])).toEqual([])
  })

  it('drops a heading with no words after the hashes', () => {
    const rows = outlineRows([heading(2, '', 3), heading(2, 'Method', 5)])
    expect(rows).toEqual([{ text: 'Method', line: 5, depth: 0 }])
  })

  it('keeps the line each heading was found on', () => {
    const rows = outlineRows([heading(1, 'Title', 1), heading(2, 'Method', 9)])
    expect(rows.map((row) => row.line)).toEqual([1, 9])
  })

  it('keeps the headings in the order they appear', () => {
    const rows = outlineRows([heading(2, 'Second', 8), heading(2, 'First', 2)])
    expect(rows.map((row) => row.text)).toEqual(['Second', 'First'])
  })

  it('lays a note written entirely in one level out flat', () => {
    const rows = outlineRows([heading(2, 'A', 1), heading(2, 'B', 4), heading(2, 'C', 7)])
    expect(rows.map((row) => row.depth)).toEqual([0, 0, 0])
  })

  it('indents each level under the one above it', () => {
    const rows = outlineRows([heading(1, 'A', 1), heading(2, 'B', 3), heading(3, 'C', 5)])
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2])
  })

  it('indents a skipped level by one step rather than by the levels skipped', () => {
    const rows = outlineRows([heading(1, 'A', 1), heading(3, 'B', 3)])
    expect(rows.map((row) => row.depth)).toEqual([0, 1])
  })

  it('puts a heading back beside the one it is a sibling of', () => {
    const rows = outlineRows([heading(1, 'A', 1), heading(3, 'B', 3), heading(2, 'C', 5)])
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1])
  })

  it('climbs back out to the top when a top-level heading comes round again', () => {
    const rows = outlineRows([
      heading(1, 'A', 1),
      heading(2, 'B', 3),
      heading(3, 'C', 5),
      heading(1, 'D', 7),
    ])
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2, 0])
  })

  it('never indents a note that starts deeper than it later goes', () => {
    const rows = outlineRows([heading(4, 'A', 1), heading(1, 'B', 3)])
    expect(rows.map((row) => row.depth)).toEqual([0, 0])
  })

  it('shows the heading text as it was written', () => {
    const rows = outlineRows([heading(2, 'A **bold** word and a [[link]]', 2)])
    expect(rows[0]?.text).toBe('A **bold** word and a [[link]]')
  })

  it('counts an empty heading out of the nesting as well as out of the list', () => {
    const rows = outlineRows([heading(1, 'A', 1), heading(2, '', 3), heading(2, 'B', 5)])
    expect(rows.map((row) => row.depth)).toEqual([0, 1])
  })
})
