import type { VaultTally } from '../shared/types'
import type { IndexedNote } from './vault'
import type { LinkTargets } from './links'
import { resolveTarget, unresolvedTargets } from './links'
import { bodyStartOf } from './parse'

export function wordsIn(text: string): number {
  const lines = text.split(/\r?\n/).slice(bodyStartOf(text))
  let words = 0
  for (const line of lines) {
    for (const run of line.split(/\s+/)) {
      if (run !== '') words += 1
    }
  }
  return words
}

export function tally(index: ReadonlyMap<string, IndexedNote>, targets: LinkTargets): VaultTally {
  const tags = new Set<string>()
  let words = 0
  let links = 0
  let tasksDone = 0
  let tasksOpen = 0

  for (const note of index.values()) {
    words += wordsIn(note.text)

    for (const link of note.parsed.links) {
      if (link.target.trim() === '') continue
      if (resolveTarget(targets, link.target) !== null) links += 1
    }

    for (const task of note.parsed.tasks) {
      if (task.done) tasksDone += 1
      else tasksOpen += 1
    }

    for (const tag of note.parsed.tags) tags.add(tag)
  }

  return {
    notes: index.size,
    words,
    links,
    unwritten: unresolvedTargets(index, targets).length,
    tags: tags.size,
    tasksDone,
    tasksOpen,
  }
}
