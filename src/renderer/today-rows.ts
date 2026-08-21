/**
 * What the day looks like, decided here rather than inside the view.
 *
 * Every branch on this screen is a case that can be got wrong quietly: an
 * empty day, a day that is over, the meeting you are late for. A component
 * cannot be asked whether it forgot one, so none of them live in the
 * component.
 */

import type { CalendarEvent, TodayTask } from '../shared/types'
import { googleEventKey } from '../shared/types'

/**
 * Where an event sits relative to now.
 *
 * An all-day entry is never `now`. It is true all day, so marking it as
 * happening would put a highlight on the one row that never tells you anything
 * about this minute — and the highlight is there to answer "what am I late
 * for", which is a question about meetings.
 */
export type EventPhase = 'past' | 'now' | 'later'

export interface EventRow {
  readonly id: string
  readonly title: string
  /** A clock time, or "All day". Never empty. */
  readonly time: string
  readonly phase: EventPhase
  readonly location: string | null
  readonly url: string | null
  /** True when a note in the vault already says it is about this event. */
  readonly hasNote: boolean
  /**
   * The event itself, because main keeps none of them: asking for the note
   * means handing the event back across the bridge.
   */
  readonly event: CalendarEvent
}

/** The time in the format this machine writes times in. */
export function formatTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function phaseOf(event: CalendarEvent, now: number): EventPhase {
  const start = new Date(event.start).getTime()
  const end = new Date(event.end).getTime()
  if (Number.isNaN(start) || Number.isNaN(end)) return 'later'
  if (event.allDay) return end <= now ? 'past' : 'later'
  if (end <= now) return 'past'
  return start <= now ? 'now' : 'later'
}

export function eventRows(
  events: readonly CalendarEvent[],
  now: Date,
  notes: Readonly<Record<string, string>> = {},
): readonly EventRow[] {
  const at = now.getTime()
  return events.map((event) => ({
    id: event.id,
    title: event.title,
    time: event.allDay ? 'All day' : formatTime(event.start),
    phase: phaseOf(event, at),
    location: event.location,
    url: event.url,
    hasNote: notes[googleEventKey(event.id)] !== undefined,
    event,
  }))
}

/** The date, spelled out, so the screen says which day it is talking about. */
export function todayLabel(now: Date): string {
  return now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
}

/**
 * One line under the date: the thing you would have asked for out loud.
 *
 * Four cases, and the empty one is deliberately not "0 events" — a day with
 * nothing in it is good news, and should read like it.
 */
export function todaySummary(rows: readonly EventRow[]): string {
  if (rows.length === 0) return 'Nothing on the calendar today.'

  const happening = rows.find((row) => row.phase === 'now')
  if (happening !== undefined) return `On now: ${happening.title}.`

  const ahead = rows.filter((row) => row.phase === 'later')
  if (ahead.length === 0) return 'That is the day done.'

  const next = ahead[0]
  if (next === undefined) return 'That is the day done.'
  return ahead.length === 1
    ? `One left: ${next.title}, ${next.time}.`
    : `${String(ahead.length)} left, next is ${next.title} at ${next.time}.`
}

export interface TaskRow {
  readonly id: string
  /** The line as written, minus the link brackets. Never empty. */
  readonly text: string
  /** "Today", "Yesterday", or the day it was written down. */
  readonly when: string
  /** True for anything older than today, which is what carried over. */
  readonly carried: boolean
  readonly path: string
  readonly line: number
}

/**
 * A task line as it reads on screen.
 *
 * `[[Weekly review]]` becomes Weekly review and `[[a note|the words]]` becomes
 * the words. The brackets are how you write a link, not something to read, and
 * the task is one line among several — the note itself is one click away.
 */
export function plainTaskText(text: string): string {
  return text.replace(/\[\[([^\]]+)\]\]/g, (_all, inner: string) => {
    const pipe = inner.indexOf('|')
    const shown = pipe === -1 ? inner : inner.slice(pipe + 1)
    const hash = shown.indexOf('#')
    return (hash === -1 ? shown : shown.slice(0, hash)).trim()
  })
}

/**
 * The day a task was written down, in the words you would use out loud.
 *
 * Parsed from the parts rather than handed to `new Date`, which would read a
 * bare date as midnight in Greenwich and name the wrong weekday for anyone
 * west of it.
 */
export function taskDayLabel(date: string, today: string): string {
  if (date === today) return 'Today'

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (match === null) return date
  const [, year, month, day] = match
  if (year === undefined || month === undefined || day === undefined) return date
  const when = new Date(Number(year), Number(month) - 1, Number(day))
  if (Number.isNaN(when.getTime())) return date

  const yesterday = new Date(when.getFullYear(), when.getMonth(), when.getDate() + 1)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const next = `${String(yesterday.getFullYear())}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`
  if (next === today) return 'Yesterday'

  return when.toLocaleDateString([], { weekday: 'long' })
}

export function taskRows(tasks: readonly TodayTask[], today: string): readonly TaskRow[] {
  return tasks.map((task) => ({
    id: `${task.path}:${String(task.line)}`,
    text: plainTaskText(task.text),
    when: taskDayLabel(task.date, today),
    carried: task.date !== today,
    path: task.path,
    line: task.line,
  }))
}

/** Today's date as the index writes it, for comparing against a task's day. */
export function isoDay(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
