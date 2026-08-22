/**
 * What the vault adds up to.
 *
 * Pure, and given the index rather than the disk, because every fact here is
 * already in memory: the notes, their text, and everything the parser found in
 * them. Nothing is stored and nothing is written — the numbers are counted
 * fresh each time they are asked for, so there is no field that can go stale
 * and quietly report last week.
 *
 * It sits apart from vault.ts for the reason links.ts already gives: the file
 * that touches the filesystem should not also be the file holding the logic
 * worth testing.
 */

import type { VaultTally } from '../shared/types'
import type { IndexedNote } from './vault'
import type { LinkTargets } from './links'
import { resolveTarget, unresolvedTargets } from './links'
import { bodyStartOf } from './parse'

/**
 * Words in the note itself, not in the frontmatter above it.
 *
 * A word is a run of non-whitespace, which counts `don't` once and `—` once
 * too. Nothing here tries to be cleverer than that: this is a number you read
 * once for the pleasure of it, not a figure anything depends on.
 */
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
      // A link with no target jumps within the same note; it goes nowhere new.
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
    // Counted by the one function that already decides what unresolved means.
    unwritten: unresolvedTargets(index, targets).length,
    tags: tags.size,
    tasksDone,
    tasksOpen,
  }
}
