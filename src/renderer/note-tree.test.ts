import { describe, expect, it } from 'vitest'
import type { VaultNote } from '../shared/types'
import { noteTree, resolveParents, wouldLoop } from './note-tree'

/**
 * Nesting is derived from what the notes say, so every way derived data can be
 * wrong is a way a note can vanish from the only list that shows it: a parent
 * that was deleted, a parent that is really a child, two notes that name each
 * other. None of those throw. All of them would hide a note.
 */

function note(title: string): VaultNote {
  return { path: `C:/vault/${title}.md`, relativePath: `${title}.md`, title }
}

const trip = note('Trip planning')
const flights = note('Flights')
const hotels = note('Hotels')
const shopping = note('Shopping')

const NOTES = [trip, flights, hotels, shopping]

/** What main sends: every name a link could be written as, lowercased. */
const TARGETS: Readonly<Record<string, string>> = Object.fromEntries(
  NOTES.map((each) => [each.title.toLowerCase(), each.path]),
)

const titles = (rows: readonly { note: VaultNote; depth: number }[]): string[] =>
  rows.map((row) => `${'  '.repeat(row.depth)}${row.note.title}`)

describe('noteTree', () => {
  it('leaves a vault nobody has nested flat', () => {
    expect(titles(noteTree(NOTES, {}, TARGETS))).toEqual([
      'Trip planning',
      'Flights',
      'Hotels',
      'Shopping',
    ])
  })

  it('puts a note under the one it names', () => {
    const parents = { [flights.path]: 'Trip planning' }
    expect(titles(noteTree(NOTES, parents, TARGETS))).toEqual([
      'Trip planning',
      '  Flights',
      'Hotels',
      'Shopping',
    ])
  })

  it('gathers every child under its parent, wherever they were in the list', () => {
    const parents = { [flights.path]: 'Trip planning', [shopping.path]: 'Trip planning' }
    expect(titles(noteTree(NOTES, parents, TARGETS))).toEqual([
      'Trip planning',
      '  Flights',
      '  Shopping',
      'Hotels',
    ])
  })

  it('nests to any depth somebody actually writes', () => {
    const parents = { [flights.path]: 'Trip planning', [hotels.path]: 'Flights' }
    expect(titles(noteTree(NOTES, parents, TARGETS))).toEqual([
      'Trip planning',
      '  Flights',
      '    Hotels',
      'Shopping',
    ])
  })

  it('marks the notes that have something under them', () => {
    const rows = noteTree(NOTES, { [flights.path]: 'Trip planning' }, TARGETS)
    expect(rows.find((row) => row.note.title === 'Trip planning')?.hasChildren).toBe(true)
    expect(rows.find((row) => row.note.title === 'Flights')?.hasChildren).toBe(false)
  })

  it('shows every note exactly once, whatever the parents say', () => {
    for (const parents of [
      {},
      { [flights.path]: 'Trip planning' },
      { [flights.path]: 'Nothing at all' },
      { [flights.path]: 'Hotels', [hotels.path]: 'Flights' },
      { [flights.path]: 'Flights' },
    ]) {
      const rows = noteTree(NOTES, parents, TARGETS)
      expect(rows).toHaveLength(NOTES.length)
      expect(new Set(rows.map((row) => row.note.path)).size).toBe(NOTES.length)
    }
  })

  it('leaves a note whose parent was deleted at the top rather than nowhere', () => {
    const rows = noteTree(NOTES, { [flights.path]: 'A note that is gone' }, TARGETS)
    expect(rows.find((row) => row.note.title === 'Flights')?.depth).toBe(0)
  })

  it('does not let a note be its own parent', () => {
    const rows = noteTree(NOTES, { [flights.path]: 'Flights' }, TARGETS)
    expect(rows.find((row) => row.note.title === 'Flights')?.depth).toBe(0)
  })

  it('breaks a loop rather than hiding both notes inside it', () => {
    const parents = { [flights.path]: 'Hotels', [hotels.path]: 'Flights' }
    const rows = noteTree(NOTES, parents, TARGETS)
    expect(rows).toHaveLength(NOTES.length)
    // One of the two keeps its parent and the other goes back to the top;
    // which one does not matter, that neither disappears does.
    expect(rows.filter((row) => row.depth === 0).length).toBeGreaterThanOrEqual(3)
  })

  it('resolves a parent named in any case, the way a link would', () => {
    const rows = noteTree(NOTES, { [flights.path]: 'trip PLANNING' }, TARGETS)
    expect(rows.find((row) => row.note.title === 'Flights')?.depth).toBe(1)
  })
})

describe('resolveParents', () => {
  it('turns the names into paths', () => {
    expect(resolveParents(NOTES, { [flights.path]: 'Trip planning' }, TARGETS)).toEqual({
      [flights.path]: trip.path,
    })
  })

  it('drops a name nothing answers to', () => {
    expect(resolveParents(NOTES, { [flights.path]: 'Gone' }, TARGETS)).toEqual({})
  })
})

describe('wouldLoop', () => {
  const nesting = { [flights.path]: trip.path, [hotels.path]: flights.path }

  it('refuses a note onto itself', () => {
    expect(wouldLoop(trip.path, trip.path, nesting)).toBe(true)
  })

  it('refuses a note onto its own child', () => {
    expect(wouldLoop(trip.path, flights.path, nesting)).toBe(true)
  })

  it('refuses a note onto a grandchild, which is the easy one to miss', () => {
    expect(wouldLoop(trip.path, hotels.path, nesting)).toBe(true)
  })

  it('allows an ordinary nesting', () => {
    expect(wouldLoop(shopping.path, trip.path, nesting)).toBe(false)
  })
})
