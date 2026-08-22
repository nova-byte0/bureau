import { describe, expect, it } from 'vitest'
import type { VaultTally } from '../shared/types'
import { EPIGRAPH, figures, written } from './colophon-lines'

const NOTHING: VaultTally = {
  notes: 0,
  words: 0,
  links: 0,
  unwritten: 0,
  tags: 0,
  tasksDone: 0,
  tasksOpen: 0,
}

function labelFor(tally: Partial<VaultTally>, id: string): string {
  const figure = figures({ ...NOTHING, ...tally }).find((entry) => entry.id === id)
  if (figure === undefined) throw new Error(`no figure called ${id}`)
  return `${figure.value} ${figure.label}`
}

describe('writing a number out', () => {
  it('leaves a small one alone', () => {
    expect(written(7)).toBe('7')
  })

  it('breaks a large one up, because five figures unbroken is a serial number', () => {
    expect(written(11402)).toBe('11,402')
  })
})

describe('the ledger', () => {
  it('agrees with the number when there is one of something', () => {
    expect(labelFor({ notes: 1 }, 'notes')).toBe('1 note')
    expect(labelFor({ unwritten: 1 }, 'unwritten')).toBe('1 note you meant to write')
    expect(labelFor({ tasksOpen: 1 }, 'open')).toBe('1 thing still waiting')
  })

  it('agrees with the number when there are several', () => {
    expect(labelFor({ notes: 2 }, 'notes')).toBe('2 notes')
    expect(labelFor({ links: 58 }, 'links')).toBe('58 links that arrive')
  })

  it('treats nothing as a plural, because it is', () => {
    expect(labelFor({}, 'notes')).toBe('0 notes')
    expect(labelFor({}, 'done')).toBe('0 things crossed off')
  })

  it('keeps every figure on an empty vault, so the list never changes shape', () => {
    expect(figures(NOTHING)).toHaveLength(7)
  })

  it('reports each count under its own name, and never swaps two of them', () => {
    const tally: VaultTally = {
      notes: 24,
      words: 11402,
      links: 58,
      unwritten: 6,
      tags: 12,
      tasksDone: 31,
      tasksOpen: 9,
    }
    expect(figures(tally).map((figure) => `${figure.value} ${figure.label}`)).toEqual([
      '24 notes',
      '11,402 words',
      '58 links that arrive',
      '6 notes you meant to write',
      '12 tags',
      '31 things crossed off',
      '9 things still waiting',
    ])
  })
})

describe('the epigraph', () => {
  it('is the quote as it was asked for, to the letter', () => {
    expect(EPIGRAPH.text).toBe(
      'Begin at the beginning, and go on till you come to the end: then stop.',
    )
    expect(EPIGRAPH.source).toBe('Lewis Carroll, Alice in Wonderland')
  })
})
