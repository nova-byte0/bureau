import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CARRIED_DAYS,
  LINKED_TIMES,
  STALE_DAYS,
  carriedForward,
  daysBetween,
  flags,
  keptMeaningToWrite,
  longestOpen,
} from './flags'
import { buildLinkTargets } from './links'
import { parseNote } from './parse'
import type { IndexedNote } from './vault'

const VAULT = join('C:', 'vault')
const TODAY = '2026-03-25'

/** A note built the way the app builds one: real text through the real parser. */
function note(relativePath: string, text: string): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  return [path, { path, relativePath, text, parsed: parseNote(text, relativePath) }]
}

/** A daily note, which is what every task rule reads. */
function daily(date: string, ...lines: string[]): [string, IndexedNote] {
  return note(`daily/${date}.md`, lines.join('\n'))
}

function indexOf(...entries: [string, IndexedNote][]): Map<string, IndexedNote> {
  return new Map(entries)
}

describe('counting days between two dates', () => {
  it('counts a single day', () => {
    expect(daysBetween('2026-03-24', '2026-03-25')).toBe(1)
  })

  it('counts across a month boundary', () => {
    expect(daysBetween('2026-02-25', '2026-03-25')).toBe(28)
  })

  it('counts across a leap day rather than assuming the month', () => {
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2)
  })

  it('says nothing rather than guessing when a date makes no sense', () => {
    expect(daysBetween('not a date', TODAY)).toBe(0)
  })
})

describe('a task written down again and again', () => {
  it('says nothing when a task appears on two days, which is a coincidence', () => {
    const index = indexOf(
      daily('2026-03-24', '- [ ] Ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('speaks up on the third day, which is a habit', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ring the bank'),
      daily('2026-03-24', '- [ ] Ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)?.text).toBe(
      'You have written “Ring the bank” on 3 separate days. It is still open.',
    )
  })

  it('matches the threshold to the constant rather than to a literal', () => {
    const dates = ['2026-03-21', '2026-03-22', '2026-03-23', '2026-03-24', '2026-03-25']
    const index = indexOf(
      ...dates.slice(0, CARRIED_DAYS).map((date) => daily(date, '- [ ] Ring the bank')),
    )
    expect(carriedForward(index)).not.toBeNull()
  })

  it('does not care about case or spacing, which is how the same task gets retyped', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ring   the Bank'),
      daily('2026-03-24', '- [ ] ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).not.toBeNull()
  })

  it('reads a task through its links, so brackets are not part of the comparison', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ask [[Weekly review|the review]]'),
      daily('2026-03-24', '- [ ] Ask the review'),
      daily('2026-03-25', '- [ ] ask   THE REVIEW'),
    )
    expect(carriedForward(index)?.text).toContain('“Ask the review”')
  })

  it('offers the first day it was written, which is the one worth opening', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ring the bank'),
      daily('2026-03-24', '- [ ] Ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)?.path).toBe(join(VAULT, 'daily', '2026-03-23.md'))
  })

  it('ignores a task once it is done, however many times it was written', () => {
    const index = indexOf(
      daily('2026-03-23', '- [x] Ring the bank'),
      daily('2026-03-24', '- [x] Ring the bank'),
      daily('2026-03-25', '- [x] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('ignores the empty task line the daily template writes', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] '),
      daily('2026-03-24', '- [ ] '),
      daily('2026-03-25', '- [ ] '),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('does not count one note written three times as three days', () => {
    const index = indexOf(
      daily('2026-03-25', '- [ ] Ring the bank', '- [ ] Ring the bank', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('reads only daily notes, because an ordinary note is not a day', () => {
    const index = indexOf(
      note('Projects.md', '- [ ] Ring the bank'),
      note('Errands.md', '- [ ] Ring the bank'),
      note('Later.md', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('picks the task carried on the most days when two qualify', () => {
    const index = indexOf(
      daily('2026-03-21', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-22', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-23', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-24', '- [ ] Find a chair'),
    )
    expect(carriedForward(index)?.text).toContain('Find a chair')
  })
})

describe('a task nobody has closed', () => {
  it('says nothing about something written recently', () => {
    const index = indexOf(daily('2026-03-24', '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)).toBeNull()
  })

  it('says nothing until it has been open long enough to have been forgotten', () => {
    const index = indexOf(daily('2026-03-13', '- [ ] Find a chair'))
    expect(daysBetween('2026-03-13', TODAY)).toBeLessThan(STALE_DAYS)
    expect(longestOpen(index, TODAY)).toBeNull()
  })

  it('speaks up once it is older than that, with the count it used', () => {
    const index = indexOf(daily('2026-03-01', '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)?.text).toBe('“Find a chair” has been open 24 days.')
  })

  it('reports the oldest one rather than the first it happened across', () => {
    const index = indexOf(
      daily('2026-02-10', '- [ ] Find a chair'),
      daily('2026-03-01', '- [ ] Order the lamp'),
    )
    expect(longestOpen(index, TODAY)?.text).toContain('Find a chair')
  })

  it('ignores today, which cannot have been forgotten yet', () => {
    const index = indexOf(daily(TODAY, '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)).toBeNull()
  })

  it('sends you to the note the task was written in', () => {
    const index = indexOf(daily('2026-03-01', '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)?.path).toBe(join(VAULT, 'daily', '2026-03-01.md'))
  })
})

describe('a name nobody has written', () => {
  function linkingNotes(count: number, target: string): [string, IndexedNote][] {
    return Array.from({ length: count }, (_unused, at) =>
      note(`note-${String(at)}.md`, `See [[${target}]].`),
    )
  }

  function flagFor(entries: [string, IndexedNote][]) {
    const index = indexOf(...entries)
    return keptMeaningToWrite(index, buildLinkTargets(index))
  }

  it('says nothing when two notes want it, which is a passing thought', () => {
    expect(flagFor(linkingNotes(2, 'Quarterly plan'))).toBeNull()
  })

  it('speaks up at the threshold, with the count it used', () => {
    expect(flagFor(linkingNotes(LINKED_TIMES, 'Quarterly plan'))?.text).toBe(
      '3 notes point at “Quarterly plan”. Nobody has written it.',
    )
  })

  it('counts notes rather than links, so one keen note is not a crowd', () => {
    expect(
      flagFor([note('Desk.md', '[[Quarterly plan]] [[Quarterly plan]] [[Quarterly plan]]')]),
    ).toBeNull()
  })

  it('says nothing once somebody writes the note', () => {
    const entries = linkingNotes(LINKED_TIMES, 'Quarterly plan')
    entries.push(note('Quarterly plan.md', 'Here at last.'))
    expect(flagFor(entries)).toBeNull()
  })

  it('treats two spellings of the same name as the same name', () => {
    expect(
      flagFor([
        note('a.md', '[[Quarterly plan]]'),
        note('b.md', '[[quarterly plan]]'),
        note('c.md', '[[QUARTERLY PLAN]]'),
      ]),
    ).not.toBeNull()
  })

  it('has nowhere to send you, because the note does not exist', () => {
    expect(flagFor(linkingNotes(LINKED_TIMES, 'Quarterly plan'))?.path).toBeNull()
  })
})

describe('what the panel is handed', () => {
  function allFlags(entries: [string, IndexedNote][]) {
    const index = indexOf(...entries)
    return flags(index, buildLinkTargets(index), TODAY)
  }

  it('says nothing at all about an empty vault', () => {
    expect(allFlags([])).toEqual([])
  })

  it('says nothing about a vault where everything is in order', () => {
    expect(allFlags([daily(TODAY, '- [ ] Find a chair'), note('Desk.md', 'All done.')])).toEqual([])
  })

  it('keeps the same order however many rules have something to say', () => {
    const entries: [string, IndexedNote][] = [
      daily('2026-02-01', '- [ ] Ring the bank'),
      daily('2026-03-23', '- [ ] Ring the bank'),
      daily('2026-03-24', '- [ ] Ring the bank'),
      note('a.md', '[[Quarterly plan]]'),
      note('b.md', '[[Quarterly plan]]'),
      note('c.md', '[[Quarterly plan]]'),
    ]
    expect(allFlags(entries).map((flag) => flag.id)).toEqual(['carried', 'stale', 'unwritten'])
  })

  it('never says more than one thing per rule', () => {
    const found = allFlags([
      daily('2026-02-01', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-23', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-24', '- [ ] Ring the bank', '- [ ] Find a chair'),
    ])
    expect(new Set(found.map((flag) => flag.id)).size).toBe(found.length)
    expect(found.length).toBeLessThanOrEqual(3)
  })
})
