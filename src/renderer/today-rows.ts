import type { CalendarEvent, TodayTask } from '../shared/types'
import { googleEventKey, isoDate, plainTaskText } from '../shared/types'

export type EventPhase = 'past' | 'now' | 'later'

export interface EventRow {
  readonly id: string
  readonly title: string
  readonly time: string
  readonly phase: EventPhase
  readonly location: string | null
  readonly url: string | null
  readonly hasNote: boolean
  readonly event: CalendarEvent
}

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

export function todayLabel(now: Date): string {
  return now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
}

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
  readonly text: string
  readonly when: string
  readonly carried: boolean
  readonly path: string
  readonly line: number
}

export function taskDayLabel(date: string, today: string): string {
  if (date === today) return 'Today'

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (match === null) return date
  const [, year, month, day] = match
  if (year === undefined || month === undefined || day === undefined) return date
  const when = new Date(Number(year), Number(month) - 1, Number(day))
  if (Number.isNaN(when.getTime())) return date

  const yesterday = new Date(when.getFullYear(), when.getMonth(), when.getDate() + 1)
  if (isoDate(yesterday) === today) return 'Yesterday'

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
