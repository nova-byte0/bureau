import type { Heading } from '../../shared/types'

export interface OutlineRow {
  readonly text: string
  readonly line: number
  readonly depth: number
}

export function outlineRows(headings: readonly Heading[]): readonly OutlineRow[] {
  const rows: OutlineRow[] = []
  const open: number[] = []

  for (const heading of headings) {
    if (heading.text === '') continue

    let outer = open[open.length - 1]
    while (outer !== undefined && outer >= heading.level) {
      open.pop()
      outer = open[open.length - 1]
    }

    rows.push({ text: heading.text, line: heading.line, depth: open.length })
    open.push(heading.level)
  }

  return rows
}
