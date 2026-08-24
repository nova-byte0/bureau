import { relative, sep } from 'node:path'
import type { VaultGraph } from '../shared/types'
import type { IndexedNote } from './vault'

export type LinkTargets = Record<string, string>

function withoutExtension(name: string): string {
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name
}

function aliasesOf(note: IndexedNote): string[] {
  const raw = note.parsed.frontmatter?.['aliases'] ?? note.parsed.frontmatter?.['alias']
  if (typeof raw === 'string') return [raw]
  if (!Array.isArray(raw)) return []
  return raw.filter((entry): entry is string => typeof entry === 'string')
}

export function buildLinkTargets(index: ReadonlyMap<string, IndexedNote>): LinkTargets {
  const notes = [...index.values()].sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  const targets: LinkTargets = {}

  const claim = (name: string, path: string): void => {
    const key = name.trim().toLowerCase()
    if (key === '') return
    targets[key] = path
  }

  for (const note of notes) {
    for (const alias of aliasesOf(note)) claim(alias, note.path)
  }
  for (const note of [...notes].reverse()) {
    claim(
      withoutExtension(note.relativePath.slice(note.relativePath.lastIndexOf('/') + 1)),
      note.path,
    )
  }
  for (const note of [...notes].reverse()) {
    claim(withoutExtension(note.relativePath), note.path)
  }

  return targets
}

export function resolveTarget(targets: LinkTargets, target: string): string | null {
  const key = target.trim().toLowerCase()
  if (key === '') return null
  return targets[key] ?? targets[withoutExtension(key)] ?? null
}

export function backlinksTo(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
  notePath: string,
): string[] {
  const found: string[] = []
  for (const note of index.values()) {
    if (note.path === notePath) continue
    const links = note.parsed.links.some((link) => resolveTarget(targets, link.target) === notePath)
    if (links) found.push(note.path)
  }
  return found.sort((a, b) => a.localeCompare(b))
}

export function unresolvedTargets(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
): string[] {
  const missing = new Map<string, string>()
  for (const note of index.values()) {
    for (const link of note.parsed.links) {
      if (link.target.trim() === '') continue
      if (resolveTarget(targets, link.target) !== null) continue
      missing.set(link.target.trim().toLowerCase(), link.target.trim())
    }
  }
  return [...missing.values()].sort((a, b) => a.localeCompare(b))
}

export function relativeTo(vaultPath: string, notePath: string): string {
  return relative(vaultPath, notePath).split(sep).join('/')
}

export function buildGraph(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
): VaultGraph {
  const nodes = [...index.values()]
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    .map((note) => ({ id: note.path, label: note.parsed.title }))

  const seen = new Set<string>()
  const edges: { from: string; to: string }[] = []

  for (const note of index.values()) {
    for (const link of note.parsed.links) {
      const to = resolveTarget(targets, link.target)
      if (to === null || to === note.path) continue

      const pair = [note.path, to].sort().join('\u0000')
      if (seen.has(pair)) continue
      seen.add(pair)
      edges.push({ from: note.path, to })
    }
  }

  edges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  return { nodes, edges }
}
