/**
 * What the colophon says, decided here rather than inside the view.
 *
 * The same reason as `today-rows.ts` and `mail-rows.ts`: a figure that is
 * wrong — a plural on a count of one, a thousands separator that never
 * arrives — is invisible in JSX and obvious to a test. The component draws
 * a list of pairs and knows nothing about what they mean.
 *
 * This file is the one place in the repo with something real in it, which is
 * a rule being broken on purpose rather than by accident. See DESIGN.md.
 */

import type { VaultTally } from '../shared/types'

/**
 * The quote, and who said it.
 *
 * Lewis Carroll, 1865, and long out of copyright. It is here because it is
 * the best description of this app anybody has written: you begin at the
 * beginning, you go on, and the sorting is somebody else's problem.
 */
export const EPIGRAPH = {
  text: 'Begin at the beginning, and go on till you come to the end: then stop.',
  said: 'the King, very gravely',
  source: 'Lewis Carroll, Alice in Wonderland',
} as const

export interface Figure {
  readonly id: string
  /** The number, already written out for reading: "1,204". */
  readonly value: string
  /** What it counts, already agreeing with the number: "note", "notes". */
  readonly label: string
}

/** Thousands separated, because five figures unbroken is a serial number. */
export function written(count: number): string {
  return count.toLocaleString('en-GB')
}

/** "1 note", "2 notes", and "0 notes" — nothing is the plural of nothing. */
function counted(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural
}

/**
 * The ledger, in the order it reads best: what you have written, what it is
 * joined up by, and what is still owed.
 *
 * A figure of nothing is kept rather than dropped. "0 still waiting" is worth
 * seeing, and a list that changes length as you use the app is a list whose
 * shape you can never learn.
 */
export function figures(tally: VaultTally): readonly Figure[] {
  return [
    { id: 'notes', value: written(tally.notes), label: counted(tally.notes, 'note', 'notes') },
    { id: 'words', value: written(tally.words), label: counted(tally.words, 'word', 'words') },
    {
      id: 'links',
      value: written(tally.links),
      label: counted(tally.links, 'link that arrives', 'links that arrive'),
    },
    {
      id: 'unwritten',
      value: written(tally.unwritten),
      label: counted(tally.unwritten, 'note you meant to write', 'notes you meant to write'),
    },
    { id: 'tags', value: written(tally.tags), label: counted(tally.tags, 'tag', 'tags') },
    {
      id: 'done',
      value: written(tally.tasksDone),
      label: counted(tally.tasksDone, 'thing crossed off', 'things crossed off'),
    },
    {
      id: 'open',
      value: written(tally.tasksOpen),
      label: counted(tally.tasksOpen, 'thing still waiting', 'things still waiting'),
    },
  ]
}
