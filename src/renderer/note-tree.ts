/**
 * The notes list as a tree, from what the notes themselves say.
 *
 * A note is nested under another by naming it in its own frontmatter —
 * `parent: 'Trip planning'` — and nothing on disk moves. That is the whole
 * design: the claim travels with the note, survives a rename of the file, can
 * be removed in Notepad, and deleting the index loses nothing but the seconds
 * it takes to read it again. It is the same shape as a note claiming a meeting
 * or a mail thread, for the same reasons.
 *
 * Which means the tree is derived, and the interesting cases are all the ways
 * derived data can be wrong: a parent that was deleted, a parent that is
 * really a child, and two notes that claim each other. None of those throw;
 * all of them would quietly hide a note from the only list that shows it.
 */

import type { VaultNote } from '../shared/types'

export interface TreeRow {
  readonly note: VaultNote
  /** 0 for a note with no parent. */
  readonly depth: number
  /** True when it has children of its own. */
  readonly hasChildren: boolean
}

/** How deep the nesting is allowed to read before it stops indenting. */
const MAX_DEPTH = 5

/**
 * The path each note is nested under, once the names have been resolved.
 *
 * `parent` holds a name, the way a `[[wikilink]]` does, so it resolves the
 * same way and through the same map — which means renaming a parent breaks
 * the nesting exactly as it breaks a link, and in the same visible way.
 */
export function resolveParents(
  notes: readonly VaultNote[],
  parents: Readonly<Record<string, string>>,
  linkTargets: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const known = new Set(notes.map((note) => note.path))
  const resolved: Record<string, string> = {}

  for (const note of notes) {
    const named = parents[note.path]
    if (named === undefined) continue

    const target = linkTargets[named.trim().toLowerCase()]
    // A parent that does not exist, or that is the note itself, leaves the
    // note at the top rather than nowhere.
    if (target === undefined || target === note.path || !known.has(target)) continue
    resolved[note.path] = target
  }

  return withoutCycles(resolved)
}

/**
 * The same map with any loop broken.
 *
 * Two notes that name each other would otherwise be two notes that are each
 * other's children and appear nowhere, which is a note you cannot find and
 * cannot fix, because the list that would let you fix it is the one hiding
 * them. Whichever note closes the loop is treated as having no parent.
 */
function withoutCycles(parents: Readonly<Record<string, string>>): Record<string, string> {
  const kept: Record<string, string> = {}

  for (const [child, parent] of Object.entries(parents)) {
    const seen = new Set([child])
    let at: string | undefined = parent
    let looping = false

    while (at !== undefined) {
      if (seen.has(at)) {
        looping = true
        break
      }
      seen.add(at)
      at = parents[at]
    }

    if (!looping) kept[child] = parent
  }

  return kept
}

/**
 * The list, in the order it is drawn: every note under its parent.
 *
 * Children keep the order the list arrived in, which is the vault's own
 * ordering, so nesting a note changes where it sits and nothing else.
 */
export function noteTree(
  notes: readonly VaultNote[],
  parents: Readonly<Record<string, string>>,
  linkTargets: Readonly<Record<string, string>>,
): readonly TreeRow[] {
  const resolved = resolveParents(notes, parents, linkTargets)

  const children = new Map<string, VaultNote[]>()
  const roots: VaultNote[] = []
  for (const note of notes) {
    const parent = resolved[note.path]
    if (parent === undefined) {
      roots.push(note)
      continue
    }
    const siblings = children.get(parent) ?? []
    siblings.push(note)
    children.set(parent, siblings)
  }

  const rows: TreeRow[] = []
  const walk = (note: VaultNote, depth: number): void => {
    const mine = children.get(note.path) ?? []
    rows.push({ note, depth, hasChildren: mine.length > 0 })
    if (depth >= MAX_DEPTH) return
    for (const child of mine) walk(child, depth + 1)
  }
  for (const root of roots) walk(root, 0)

  return rows
}

/**
 * Would nesting this note under that one make a loop?
 *
 * Asked before the write rather than repaired after it. Dropping a note onto
 * its own descendant is an easy mistake with a mouse, and the honest answer is
 * to refuse the drop rather than to accept it and quietly drop the parent.
 */
export function wouldLoop(
  childPath: string,
  parentPath: string,
  resolved: Readonly<Record<string, string>>,
): boolean {
  if (childPath === parentPath) return true

  const seen = new Set([childPath])
  let at: string | undefined = parentPath
  while (at !== undefined) {
    if (seen.has(at)) return true
    seen.add(at)
    at = resolved[at]
  }
  return false
}
