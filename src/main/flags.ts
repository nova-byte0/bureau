import type { CalendarEvent, Flag, MailThread } from '../shared/types'
import { draftIn, gmailThreadKey, googleEventKey, plainTaskText } from '../shared/types'
import type { IndexedNote } from './vault'
import type { LinkTargets } from './links'
import { resolveTarget } from './links'
import { dailyNoteDate, notesClaiming } from './search'

export const CARRIED_DAYS = 3

export const LINKED_TIMES = 3

export const STALE_DAYS = 14

function sameTask(text: string): string {
  return plainTaskText(text).toLowerCase().replace(/\s+/g, ' ').trim()
}

function days(count: number): string {
  return count === 1 ? '1 day' : `${String(count)} days`
}

function quoted(text: string): string {
  return `“${text}”`
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end)) return 0
  return Math.round((end - start) / 86400000)
}

interface OpenTask {
  readonly text: string
  readonly path: string
  readonly line: number
  readonly date: string
}

function openDailyTasks(index: ReadonlyMap<string, IndexedNote>): readonly OpenTask[] {
  const found: OpenTask[] = []
  for (const note of index.values()) {
    const date = dailyNoteDate(note.relativePath)
    if (date === null) continue
    for (const task of note.parsed.tasks) {
      if (task.done) continue
      if (task.text.trim() === '') continue
      found.push({ text: task.text.trim(), path: note.path, line: task.line, date })
    }
  }
  return found
}

export function carriedForward(index: ReadonlyMap<string, IndexedNote>): Flag | null {
  const byText = new Map<string, OpenTask[]>()
  for (const task of openDailyTasks(index)) {
    const key = sameTask(task.text)
    if (key === '') continue
    const seen = byText.get(key)
    if (seen === undefined) byText.set(key, [task])
    else seen.push(task)
  }

  let worst: { readonly task: OpenTask; readonly count: number } | null = null
  for (const tasks of byText.values()) {
    const dates = new Set(tasks.map((task) => task.date))
    if (dates.size < CARRIED_DAYS) continue
    const oldest = [...tasks].sort((a, b) => a.date.localeCompare(b.date))[0]
    if (oldest === undefined) continue
    if (worst !== null && dates.size <= worst.count) continue
    worst = { task: oldest, count: dates.size }
  }

  if (worst === null) return null
  return {
    id: 'carried',
    text: `You have written ${quoted(plainTaskText(worst.task.text))} on ${String(worst.count)} separate days. It is still open.`,
    path: worst.task.path,
    line: worst.task.line,
  }
}

export function longestOpen(index: ReadonlyMap<string, IndexedNote>, today: string): Flag | null {
  let oldest: OpenTask | null = null
  for (const task of openDailyTasks(index)) {
    if (task.date >= today) continue
    if (oldest === null || task.date < oldest.date) oldest = task
  }

  if (oldest === null) return null
  const age = daysBetween(oldest.date, today)
  if (age < STALE_DAYS) return null

  return {
    id: 'stale',
    text: `${quoted(plainTaskText(oldest.text))} has been open ${days(age)}.`,
    path: oldest.path,
    line: oldest.line,
  }
}

export function keptMeaningToWrite(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
): Flag | null {
  const wanted = new Map<string, { name: string; notes: Set<string> }>()

  for (const note of index.values()) {
    for (const link of note.parsed.links) {
      const name = link.target.trim()
      if (name === '') continue
      if (resolveTarget(targets, name) !== null) continue
      const key = name.toLowerCase()
      const seen = wanted.get(key)
      if (seen === undefined) wanted.set(key, { name, notes: new Set([note.path]) })
      else seen.notes.add(note.path)
    }
  }

  let worst: { name: string; count: number } | null = null
  for (const entry of wanted.values()) {
    if (entry.notes.size < LINKED_TIMES) continue
    if (worst !== null && entry.notes.size <= worst.count) continue
    worst = { name: entry.name, count: entry.notes.size }
  }

  if (worst === null) return null
  return {
    id: 'unwritten',
    text: `${String(worst.count)} notes point at ${quoted(worst.name)}. Nobody has written it.`,
    path: null,
    line: null,
  }
}

export interface SeenAtGoogle {
  readonly threads: readonly MailThread[]
  readonly events: readonly CalendarEvent[]
}

export const NOTHING_SEEN: SeenAtGoogle = { threads: [], events: [] }

export interface SeenFetch<T> {
  readonly what: T
  readonly at: number
}

export const SEEN_FRESH_MS = 12 * 60 * 60 * 1000

export function fresh<T>(seen: SeenFetch<T> | null, now: number, empty: T): T {
  if (seen === null) return empty
  return now - seen.at < SEEN_FRESH_MS ? seen.what : empty
}

export const WAITING_DAYS = 7

export function waitingLongest(seen: SeenAtGoogle, now: Date): Flag | null {
  let oldest: { readonly thread: MailThread; readonly at: number } | null = null
  for (const thread of seen.threads) {
    const at = Date.parse(thread.at)
    if (Number.isNaN(at)) continue
    if (oldest === null || at < oldest.at) oldest = { thread, at }
  }
  if (oldest === null) return null

  const age = Math.floor((now.getTime() - oldest.at) / 86400000)
  if (age < WAITING_DAYS) return null

  return {
    id: 'waiting',
    text: `${quoted(oldest.thread.subject)} from ${oldest.thread.from} has been waiting ${days(age)} for a reply.`,
    path: null,
    line: null,
  }
}

export function meetingWithoutNote(
  seen: SeenAtGoogle,
  claimed: Readonly<Record<string, string>>,
  now: Date,
): Flag | null {
  let next: { readonly event: CalendarEvent; readonly at: number } | null = null
  for (const event of seen.events) {
    if (event.allDay) continue
    const at = Date.parse(event.start)
    if (Number.isNaN(at) || at <= now.getTime()) continue
    if (claimed[googleEventKey(event.id)] !== undefined) continue
    if (next === null || at < next.at) next = { event, at }
  }
  if (next === null) return null

  const when = new Date(next.at)
  const hour = String(when.getHours()).padStart(2, '0')
  const minute = String(when.getMinutes()).padStart(2, '0')
  return {
    id: 'unnoted',
    text: `${quoted(next.event.title)} at ${hour}:${minute} has no note.`,
    path: null,
    line: null,
  }
}

export function abandonedReply(
  index: ReadonlyMap<string, IndexedNote>,
  seen: SeenAtGoogle,
  today: string,
): Flag | null {
  const waiting = new Map(seen.threads.map((thread) => [gmailThreadKey(thread.id), thread]))

  let oldest: { readonly note: IndexedNote; readonly from: string; readonly date: string } | null =
    null

  for (const note of index.values()) {
    const front = note.parsed.frontmatter
    if (front === null) continue
    const key: unknown = front['message']
    if (typeof key !== 'string' || key === '') continue
    const thread = waiting.get(key)
    if (thread === undefined) continue
    if (draftIn(note.text) === null) continue

    const date: unknown = front['date']
    if (typeof date !== 'string' || !ISO_DAY.test(date)) continue
    if (oldest !== null && date >= oldest.date) continue
    oldest = { note, from: thread.from, date }
  }

  if (oldest === null) return null

  const age = daysBetween(oldest.date, today)
  return {
    id: 'abandoned',
    text: `You started a reply to ${oldest.from} and have not sent it. Their message is ${days(age)} old.`,
    path: oldest.note.path,
    line: null,
  }
}

export function flags(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
  today: string,
  seen: SeenAtGoogle = NOTHING_SEEN,
  now: Date = new Date(),
): readonly Flag[] {
  const found = [
    carriedForward(index),
    longestOpen(index, today),
    keptMeaningToWrite(index, targets),
    waitingLongest(seen, now),
    meetingWithoutNote(seen, notesClaiming(index, 'event'), now),
    abandonedReply(index, seen, today),
  ]
  return found.filter((flag): flag is Flag => flag !== null)
}
