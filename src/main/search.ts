import type { SearchHit, SearchResult, TagCount, TodayTask } from '../shared/types'
import type { IndexedNote } from './vault'

const CONTEXT = 40

const HITS_PER_NOTE = 4

const MAX_RESULTS = 60

function terms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== '')
}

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

export function notesWithTag(index: ReadonlyMap<string, IndexedNote>, tag: string): IndexedNote[] {
  const wanted = tag.trim().toLowerCase()
  if (wanted === '') return []
  return [...index.values()]
    .filter((note) => note.parsed.tags.some((each) => each.toLowerCase() === wanted))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

export const DAILY_TASK_DAYS = 7

const DAILY_NOTE = /^daily\/(\d{4}-\d{2}-\d{2})\.md$/i

export function dailyNoteDate(relativePath: string): string | null {
  return DAILY_NOTE.exec(relativePath)?.[1] ?? null
}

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

  return found.sort((a, b) => b.date.localeCompare(a.date) || a.line - b.line)
}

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
