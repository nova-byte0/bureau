import type { VaultTally } from '../shared/types'

export const EPIGRAPH = {
  text: 'Begin at the beginning, and go on till you come to the end: then stop.',
  said: 'the King, very gravely',
  source: 'Lewis Carroll, Alice in Wonderland',
} as const

export interface Figure {
  readonly id: string
  readonly value: string
  readonly label: string
}

export function written(count: number): string {
  return count.toLocaleString('en-GB')
}

function counted(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural
}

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
