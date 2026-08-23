import type { SearchHit, SearchResult, TagCount, TodayTask } from '../shared/types'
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

/**
 * How far back Today looks for open tasks.
 *
 * A week, because it is the window in which "I meant to do that" is still
 * true. Every open task in the vault would be honest and useless — hundreds of
 * lines, most of them from notes you have moved on from — and a task with a
 * date written into it would mean inventing a syntax to be taught, which is
 * the trap this project has fallen into three times. The daily note already
 * says when you wrote something down, so it is what the recency comes from.
 */
export const DAILY_TASK_DAYS = 7

/** `daily/YYYY-MM-DD.md` — the one filename convention the app writes itself. */
const DAILY_NOTE = /^daily\/(\d{4}-\d{2}-\d{2})\.md$/i

export function dailyNoteDate(relativePath: string): string | null {
  return DAILY_NOTE.exec(relativePath)?.[1] ?? null
}

/**
 * Open tasks from the daily notes between two dates, inclusive.
 *
 * The bounds are ISO dates rather than a count of days, so the arithmetic
 * about what "a week ago" means happens once, where a Date is available, and
 * this stays a comparison of strings that sort correctly.
 *
 * Empty tasks are skipped: the daily template itself writes a bare `- [ ] ` to
 * type into, and it would otherwise appear every day as a blank row.
 */
export function recentDailyTasks(
  notes: ReadonlyMap<string, IndexedNote>,
  from: string,
  to: string,
): readonly TodayTask[] {
  const found: TodayTask[] = []

  for (const note of notes.values()) {
    const date = dailyNoteDate(note.relativePath)
    if (date === null || date < from || date > to) continue

    for (const task of note.parsed.tasks) {
      if (task.done) continue
      const text = task.text.trim()
      if (text === '') continue
      found.push({
        text,
        line: task.line,
        path: note.path,
        relativePath: note.relativePath,
        date,
      })
    }
  }

  // Today first, then backwards. What you wrote down most recently is what you
  // are most likely to still mean.
  return found.sort((a, b) => b.date.localeCompare(a.date) || a.line - b.line)
}

/**
 * Which note is about which thing, read out of frontmatter.
 *
 * Computed from the files every time, like backlinks and tags: there is no
 * table of attachments anywhere, and deleting the index loses nothing. A note
 * claims something by saying so in its own frontmatter, which means the claim
 * travels with the note, survives a rename, and can be edited or removed with
 * any text editor.
 *
 * The field is a parameter because there are two of them now — `event` for a
 * meeting, `message` for a mail thread — and the reading of them was the same
 * twelve lines both times. This is the rule about abstractions waiting for
 * their second implementation, arriving.
 *
 * If two notes claim the same thing — copy a note, keep the frontmatter — the
 * first by path wins, so the answer is at least stable between launches.
 */
export function notesClaiming(
  notes: ReadonlyMap<string, IndexedNote>,
  field: string,
): Readonly<Record<string, string>> {
  const claimed: Record<string, string> = {}

  for (const note of [...notes.values()].sort((a, b) => a.path.localeCompare(b.path))) {
    const key: unknown = note.parsed.frontmatter?.[field]
    if (typeof key !== 'string' || key === '') continue
    claimed[key] ??= note.path
  }

  return claimed
}

/**
 * What each note says it belongs under, by path.
 *
 * Not `notesClaiming`: that answers "which note claims this thing", where the
 * thing is claimed once. Any number of notes can name the same parent, and the
 * question here is the other way round — for each note, what did it name. Same
 * frontmatter, opposite direction, so it is a different function rather than a
 * clever argument to that one.
 *
 * The value is a name, not a path, and is resolved the way a `[[wikilink]]` is
 * resolved. Nothing is validated here: a parent that does not exist is a fact
 * about the vault, and the window is where it becomes a note with no parent.
 */
export function noteParents(
  notes: ReadonlyMap<string, IndexedNote>,
): Readonly<Record<string, string>> {
  const named: Record<string, string> = {}

  for (const note of notes.values()) {
    const parent: unknown = note.parsed.frontmatter?.['parent']
    if (typeof parent !== 'string' || parent.trim() === '') continue
    named[note.path] = parent.trim()
  }

  return named
}

/**
 * The daily note before this one, whichever day that was.
 *
 * Not "yesterday": you do not write every day, and a Monday that reached back
 * only to Sunday would drop everything from Friday. The most recent one before
 * today is the one you were last looking at, which is what carrying forward
 * means.
 */
export function previousDaily(
  index: ReadonlyMap<string, IndexedNote>,
  before: string,
): IndexedNote | null {
  let latest: { readonly note: IndexedNote; readonly date: string } | null = null
  for (const note of index.values()) {
    const date = dailyNoteDate(note.relativePath)
    if (date === null || date >= before) continue
    if (latest !== null && date <= latest.date) continue
    latest = { note, date }
  }
  return latest?.note ?? null
}

/**
 * The unfinished tasks of a note, exactly as they are written.
 *
 * Taken from the note's own lines rather than rebuilt from the parsed text, so
 * indentation, a nested list, a `#tag` or a `[[link]]` inside the task all
 * survive the trip. What you wrote is what moves.
 *
 * The blank `- [ ] ` the template leaves for you to type into is skipped, or
 * every day would inherit a row of nothing from the day before.
 */
export function openTaskLines(note: IndexedNote): readonly string[] {
  const lines = note.text.split(/\r?\n/)
  const carried: string[] = []
  for (const task of note.parsed.tasks) {
    if (task.done) continue
    if (task.text.trim() === '') continue
    const line = lines[task.line - 1]
    if (line !== undefined && line.trim() !== '') carried.push(line)
  }
  return carried
}
