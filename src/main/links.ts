import { relative, sep } from 'node:path'
import type { IndexedNote } from './vault'

/**
 * Name to file, and the inverse.
 *
 * `[[Weekly review]]` is a name, not a path, so something has to decide which
 * file it means. That is all this does. It is pure — given an index it needs no
 * disk and no Electron — which is why it sits apart from vault.ts rather than
 * inside it: the file that touches the filesystem should not also be the file
 * that holds the trickiest pure logic in the app.
 *
 * Unresolved links are a feature, not an error. Writing `[[Quarterly plan]]`
 * before that note exists is how you plan to write it.
 */

/** Every name a link could be written as, pointing at the file it means. */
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

/**
 * Build the lookup a `[[link]]` is resolved against.
 *
 * The order in ARCHITECTURE is exact relative path, then filename, then alias.
 * That order is baked in here by filling the map in reverse: aliases go in
 * first and can be overwritten by a filename, which can be overwritten by a
 * full relative path. A later, weaker claim never displaces a stronger one.
 *
 * Two notes can share a filename in different folders. The first by sorted
 * path wins, so the answer is at least the same every time you ask.
 */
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

/** The file a link means, or null when it has not been written yet. */
export function resolveTarget(targets: LinkTargets, target: string): string | null {
  const key = target.trim().toLowerCase()
  if (key === '') return null
  return targets[key] ?? targets[withoutExtension(key)] ?? null
}

/**
 * Notes that link to this one.
 *
 * Computed, never stored: for note X, every note whose resolved links include
 * X. Delete the index and this costs the seconds it takes to rebuild.
 */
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

/** Names that have been linked to but never written. Notes you meant to write. */
export function unresolvedTargets(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
): string[] {
  const missing = new Map<string, string>()
  for (const note of index.values()) {
    for (const link of note.parsed.links) {
      // A link with no target is a jump within the same note, not a missing one.
      if (link.target.trim() === '') continue
      if (resolveTarget(targets, link.target) !== null) continue
      missing.set(link.target.trim().toLowerCase(), link.target.trim())
    }
  }
  return [...missing.values()].sort((a, b) => a.localeCompare(b))
}

/** The vault-relative path a note would have, for display. */
export function relativeTo(vaultPath: string, notePath: string): string {
  return relative(vaultPath, notePath).split(sep).join('/')
}
