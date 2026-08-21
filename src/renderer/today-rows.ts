/**
 * What the day looks like, decided here rather than inside the view.
 *
 * Every branch on this screen is a case that can be got wrong quietly: an
 * empty day, a day that is over, the meeting you are late for. A component
 * cannot be asked whether it forgot one, so none of them live in the
 * component.
 */

import type { CalendarEvent } from '../shared/types'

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

export function eventRows(events: readonly CalendarEvent[], now: Date): readonly EventRow[] {
  const at = now.getTime()
  return events.map((event) => ({
    id: event.id,
    title: event.title,
    time: event.allDay ? 'All day' : formatTime(event.start),
    phase: phaseOf(event, at),
    location: event.location,
    url: event.url,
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
