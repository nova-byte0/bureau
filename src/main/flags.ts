/**
 * The first thing in Bureau with an opinion.
 *
 * Everything before this showed you your own things back: your notes, your
 * day, your inbox. These are observations — statements about the vault that
 * nobody typed, which is a different kind of feature and fails differently.
 * It does not crash; it is confidently wrong, and you find out by disagreeing
 * with it twice and then never reading it again.
 *
 * Two decisions follow from that and both are structural rather than promised:
 *
 * Every rule here is arithmetic. Not one of them needs a model. "You have
 * written this down on four days and it is still open" is counting; "this
 * seems urgent" is not, and nothing here attempts the second kind. A rule can
 * be explained to you when you disagree with it, and that is the only reason
 * you would read a second one after the first was wrong.
 *
 * Each rule reports at most one thing. Three observations you can argue with
 * beat nine you scroll past, and a panel that is always the same shape is one
 * you can learn to read at a glance.
 *
 * Nothing here is stored, nothing is written, and nothing leaves the machine.
 */

import type { CalendarEvent, Flag, MailThread } from '../shared/types'
import { draftIn, gmailThreadKey, googleEventKey, plainTaskText } from '../shared/types'
import type { IndexedNote } from './vault'
import type { LinkTargets } from './links'
import { resolveTarget } from './links'
import { dailyNoteDate, notesClaiming } from './search'

/**
 * How many separate days a task has to have been written on before it counts
 * as carried rather than repeated. Two is a coincidence; three is a habit.
 */
export const CARRIED_DAYS = 3

/**
 * How many notes have to point at a name nobody has written before it is worth
 * mentioning. One link is a passing thought; three is a note you keep meaning
 * to write.
 */
export const LINKED_TIMES = 3

/** Nothing is said about a task until it has been open at least this long. */
export const STALE_DAYS = 14

/** Whitespace collapsed and case dropped: two ways of typing the same task. */
function sameTask(text: string): string {
  return plainTaskText(text).toLowerCase().replace(/\s+/g, ' ').trim()
}

/** "day" or "days", so the sentence agrees with the number in front of it. */
function days(count: number): string {
  return count === 1 ? '1 day' : `${String(count)} days`
}

/**
 * A title, a subject or a task, quoted the same way in every sentence.
 *
 * Six rules write a sentence with something of yours inside it, and six
 * places deciding what quotation marks look like is five too many.
 */
function quoted(text: string): string {
  return `“${text}”`
}

/** A date as the frontmatter writes it, and the only shape this trusts. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** Whole days between two ISO dates, counted as calendar days rather than hours. */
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

/** Every unfinished task in a daily note, with the day it was written on. */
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

/**
 * The same task, written down again and again.
 *
 * Copying a task forward is how a daily note works, so this is not news until
 * it has happened often enough to be a pattern. The oldest instance is the one
 * offered, because that is the one you would want to look at.
 */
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
    // The first time you wrote it, which is the one worth opening.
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

/**
 * A task that has been open longer than Today will ever show you.
 *
 * Today reads the last week of daily notes, so anything older than that is
 * invisible in the app entirely. This is the rule most likely to say something
 * you had genuinely forgotten, which is the whole exit condition for M5.
 */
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

/**
 * A name several notes point at and nobody has written.
 *
 * The unwritten list already shows every one of them; this says which one you
 * keep reaching for. Counted by notes rather than by links, so writing the
 * same name four times in one note is one note wanting it, not four.
 */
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

/**
 * What Google last said, for the three rules that cannot be answered from the
 * vault alone.
 *
 * Handed in rather than fetched, so every rule here stays arithmetic over
 * values a test can write down. Empty is the honest answer when nothing has
 * been fetched, or when what was fetched is too old to speak for: a rule with
 * no data says nothing rather than guessing.
 */
export interface SeenAtGoogle {
  /** Threads Google says are waiting on a reply from you. Already filtered. */
  readonly threads: readonly MailThread[]
  /** Today's events, as fetched. */
  readonly events: readonly CalendarEvent[]
}

export const NOTHING_SEEN: SeenAtGoogle = { threads: [], events: [] }

/** Something fetched from Google, and when. */
export interface SeenFetch<T> {
  readonly what: T
  readonly at: number
}

/**
 * How long an answer from Google is allowed to speak for. Twelve hours.
 *
 * Long enough that opening Mail in the morning still lets the panel say
 * something at four in the afternoon, which is the whole point of keeping the
 * answer at all. Short enough that an app left running for days cannot tell
 * you on Thursday what your inbox looked like on Monday.
 *
 * A dial nobody has watched yet, like the three thresholds above.
 */
export const SEEN_FRESH_MS = 12 * 60 * 60 * 1000

/**
 * What was fetched, or nothing once it is too old to answer for.
 *
 * The expiry lives here rather than beside the variable it guards, because
 * "how stale is too stale" is a judgement and judgements in main are
 * judgements no test can ask about.
 */
export function fresh<T>(seen: SeenFetch<T> | null, now: number, empty: T): T {
  if (seen === null) return empty
  return now - seen.at < SEEN_FRESH_MS ? seen.what : empty
}

/**
 * How long a thread has to have been waiting before it is worth saying so.
 *
 * A week. Mail already lists everything waiting on a reply, so this rule earns
 * its place only for the one you have stopped seeing, and something that
 * arrived on Tuesday is not that.
 */
export const WAITING_DAYS = 7

/**
 * The thread you have stopped seeing.
 *
 * Mail sorts newest first, deliberately: the thing you have not answered
 * longest is not the urgent one. The cost of that is a bottom of the list, and
 * this rule is about what falls off it. Google decides what is still waiting;
 * this only picks the oldest of what it was given.
 */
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

/**
 * A meeting still to come today that nothing has been written about.
 *
 * The next one rather than the first: at five in the afternoon, being told
 * about the nine o'clock standup is not an observation, it is a receipt.
 *
 * All-day entries are skipped. A birthday or a week of leave is a marker on
 * the calendar rather than a meeting you would take notes in, and a rule that
 * says "write something about this" for one of those is one you learn to
 * ignore.
 */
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

/**
 * A reply you began writing and never sent.
 *
 * Two halves from two places, and the split is the point. Whether you still
 * owe the reply is Google's to say: the draft sits in a note, and a note cannot
 * know that you answered from your phone an hour later. So this speaks only
 * about a thread Google still reports as waiting on you.
 *
 * How long it has been is the note's to say. The date in its frontmatter was
 * written when the note was made, which means the number in the sentence is one
 * you can check by opening the note it is about — and checking the number is
 * the only reason anyone reads a second observation after the first was wrong.
 */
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

/**
 * Everything worth saying, in a fixed order.
 *
 * The order is the order and does not depend on the vault: a panel whose rows
 * move about is one you have to read rather than glance at. A rule with
 * nothing to say is absent rather than present and empty.
 *
 * The vault-only three come first, and not because they matter more. They are
 * the three that can always be answered; the other three go quiet whenever
 * Google has not been asked recently, and a panel whose first line comes and
 * goes with the network is one whose shape you cannot learn.
 */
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
