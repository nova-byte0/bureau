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

import type { Flag } from '../shared/types'
import { plainTaskText } from '../shared/types'
import type { IndexedNote } from './vault'
import type { LinkTargets } from './links'
import { resolveTarget } from './links'
import { dailyNoteDate } from './search'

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
    text: `You have written “${plainTaskText(worst.task.text)}” on ${String(worst.count)} separate days. It is still open.`,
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
    text: `“${plainTaskText(oldest.text)}” has been open ${days(age)}.`,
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
    text: `${String(worst.count)} notes point at “${worst.name}”. Nobody has written it.`,
    path: null,
    line: null,
  }
}

/**
 * Everything worth saying, in a fixed order.
 *
 * The order is the order and does not depend on the vault: a panel whose rows
 * move about is one you have to read rather than glance at. A rule with
 * nothing to say is absent rather than present and empty.
 */
export function flags(
  index: ReadonlyMap<string, IndexedNote>,
  targets: LinkTargets,
  today: string,
): readonly Flag[] {
  const found = [
    carriedForward(index),
    longestOpen(index, today),
    keptMeaningToWrite(index, targets),
  ]
  return found.filter((flag): flag is Flag => flag !== null)
}
