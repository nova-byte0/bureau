import type { VaultNote } from '../shared/types'

export interface TreeRow {
  readonly note: VaultNote
  readonly depth: number
  readonly hasChildren: boolean
}

const MAX_DEPTH = 5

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
    if (target === undefined || target === note.path || !known.has(target)) continue
    resolved[note.path] = target
  }

  return withoutCycles(resolved)
}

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
