import type { SearchHit, SearchResult } from '../shared/types'
import type { IndexedNote } from './vault'

/**
 * Finding a note by what it says, or by what it is tagged.
 *
 * Pure, like links.ts: given an index it needs no disk. Deliberately simple —
 * every term must appear somewhere in the note, and lines containing a term are
 * shown with enough either side to recognise them. No stemming, no ranking
 * model, no dependency. If that stops being enough, the thing to add is a real
 * index, and it will be a rebuildable cache like everything else derived.
 */

/** Characters of context either side of a match. */
const CONTEXT = 40

/** Lines shown per note, so one enormous note cannot fill the results. */
const HITS_PER_NOTE = 4

/** Notes shown at all, for the same reason. */
const MAX_RESULTS = 60

function terms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== '')
}

/** A window of the line around a match, marked where it was cut. */
function context(
  line: string,
  at: number,
  length: number,
): { text: string; from: number; to: number } {
  const start = Math.max(0, at - CONTEXT)
  const end = Math.min(line.length, at + length + CONTEXT)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < line.length ? '…' : ''
  const text = prefix + line.slice(start, end) + suffix
  const from = prefix.length + (at - start)
  return { text, from, to: from + length }
}

function hitsIn(note: IndexedNote, wanted: readonly string[]): SearchHit[] {
  const hits: SearchHit[] = []
  const lines = note.text.split(/\r?\n/)

  for (let i = 0; i < lines.length && hits.length < HITS_PER_NOTE; i += 1) {
    const line = lines[i]
    if (line === undefined || line.trim() === '') continue

    const haystack = line.toLowerCase()
    // The earliest term on this line decides where the context is centred.
    let at = -1
    let length = 0
    for (const term of wanted) {
      const found = haystack.indexOf(term)
      if (found === -1) continue
      if (at === -1 || found < at) {
        at = found
        length = term.length
      }
    }
    if (at === -1) continue

    hits.push({ line: i + 1, ...context(line, at, length) })
  }

  return hits
}

/**
 * Notes matching every term, most relevant first.
 *
 * "Every term" rather than "any term", because a search that returns more
 * results the more you type is not a search. A term counts whether it is in the
 * text or only in the title, so searching a note's name still finds it even
 * when the name appears nowhere inside it.
 */
export function search(index: ReadonlyMap<string, IndexedNote>, query: string): SearchResult[] {
  const wanted = terms(query)
  if (wanted.length === 0) return []

  const whole = query.trim().toLowerCase()
  const scored: { result: SearchResult; score: number; relativePath: string }[] = []

  for (const note of index.values()) {
    const text = note.text.toLowerCase()
    const title = note.parsed.title.toLowerCase()
    if (!wanted.every((term) => text.includes(term) || title.includes(term))) continue

    const hits = hitsIn(note, wanted)

    // A note called what you typed is what you meant, even if the words appear
    // more often somewhere else.
    let score = 0
    if (title === whole) score += 400
    else if (title.includes(whole)) score += 200
    score += wanted.filter((term) => title.includes(term)).length * 40
    score += hits.length * 4

    scored.push({
      score,
      relativePath: note.relativePath,
      result: {
        path: note.path,
        relativePath: note.relativePath,
        title: note.parsed.title,
        hits,
      },
    })
  }

  return scored
    .sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath))
    .slice(0, MAX_RESULTS)
    .map((entry) => entry.result)
}

/** A tag, and how many notes carry it. */
export interface TagCount {
  readonly tag: string
  readonly count: number
}

/**
 * Every tag in the vault, most used first.
 *
 * Tags are not declared anywhere; they exist because you wrote one. This is the
 * whole tag system — there is nothing to create, rename or delete, and nothing
 * to keep in step with the notes, because it is read back out of them.
 */
export function tagIndex(index: ReadonlyMap<string, IndexedNote>): TagCount[] {
  const counts = new Map<string, number>()
  for (const note of index.values()) {
    for (const tag of note.parsed.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

/**
 * The notes carrying a tag.
 *
 * An exact match, not a prefix: `#work` does not collect `#work/admin`. Nesting
 * tags with a slash is a convention people use, and quietly folding the
 * children into the parent would make the counts disagree with the list.
 */
export function notesWithTag(index: ReadonlyMap<string, IndexedNote>, tag: string): IndexedNote[] {
  const wanted = tag.trim().toLowerCase()
  if (wanted === '') return []
  return [...index.values()]
    .filter((note) => note.parsed.tags.some((each) => each.toLowerCase() === wanted))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}
