import type { ReactElement } from 'react'
import type { CalendarEvent, GoogleStatus, TodayEvents, TodayTask } from '../shared/types'
import { isoDate } from '../shared/types'
import { eventRows, taskRows, todayLabel, todaySummary } from './today-rows'

/**
 * The day, and the first screen in Bureau that shows something you did not
 * type.
 *
 * It is derived and it files nothing: delete this view and a way of looking at
 * the day is lost, not a single byte of anything. Nothing here is stored, and
 * nothing here can change what is on the calendar — the only way out to Google
 * is a link to the event in Google's own interface, for the one thing Bureau
 * deliberately does not do.
 */
export function Today({
  status,
  today,
  tasks,
  eventNotes,
  loading,
  now,
  onRefresh,
  onConnect,
  onOpenLink,
  onOpenTask,
  onOpenEventNote,
}: {
  readonly status: GoogleStatus
  readonly today: TodayEvents | null
  readonly tasks: readonly TodayTask[]
  /** Which events already have a note, so the button can say which it will do. */
  readonly eventNotes: Readonly<Record<string, string>>
  readonly loading: boolean
  /** Passed in rather than read here, so what is shown is a pure function of it. */
  readonly now: Date
  readonly onRefresh: () => void
  readonly onConnect: () => void
  readonly onOpenLink: (url: string) => void
  readonly onOpenTask: (path: string, line: number) => void
  readonly onOpenEventNote: (event: CalendarEvent) => void
}): ReactElement {
  const rows = today?.state === 'events' ? eventRows(today.events, now, eventNotes) : []
  const tasksToDo = taskRows(tasks, isoDate(now))

  return (
    <section className="screen">
      <header className="screen__head">
        <div>
          <h1 className="screen__date">{todayLabel(now)}</h1>
          {today?.state === 'events' && <p className="screen__summary">{todaySummary(rows)}</p>}
        </div>
        {status.state === 'connected' && (
          <button type="button" className="button" onClick={onRefresh} disabled={loading}>
            {loading ? 'Looking…' : 'Refresh'}
          </button>
        )}
      </header>

      {status.state !== 'connected' ? (
        <p className="screen__note">
          Bureau is not reading a calendar yet.{' '}
          {status.state === 'unconfigured' ? (
            <>Settings is where you put the Google client id it needs.</>
          ) : (
            <button
              type="button"
              className="button button--quiet screen__inline"
              onClick={onConnect}
            >
              Connect one
            </button>
          )}
        </p>
      ) : today === null ? (
        <p className="screen__note">Looking…</p>
      ) : today.state === 'error' ? (
        // Nothing is cached, so there is no yesterday to fall back to. Saying
        // so is the honest answer and the one that cannot mislead.
        <p className="screen__note screen__note--failed">{today.message}</p>
      ) : rows.length === 0 ? (
        <p className="screen__note">Nothing is booked. The day is yours.</p>
      ) : (
        <ol className="screen__list">
          {rows.map((row) => (
            <li key={row.id} className={`today__event today__event--${row.phase}`}>
              <span className="today__time">{row.time}</span>
              <span className="today__what">
                <span className="today__title">{row.title}</span>
                {row.location !== null && <span className="today__where">{row.location}</span>}
              </span>
              <button
                type="button"
                className={
                  row.hasNote ? 'screen__note-link screen__note-link--has' : 'screen__note-link'
                }
                title={
                  row.hasNote
                    ? 'Open the note about this meeting'
                    : 'Write a note about this meeting'
                }
                onClick={() => {
                  onOpenEventNote(row.event)
                }}
              >
                {row.hasNote ? 'Open note' : 'Note'}
              </button>
              {row.url !== null && (
                <button
                  type="button"
                  className="screen__open"
                  title="Open in Google Calendar"
                  onClick={() => {
                    if (row.url !== null) onOpenLink(row.url)
                  }}
                >
                  ↗
                </button>
              )}
            </li>
          ))}
        </ol>
      )}

      <section className="today__tasks">
        <h2 className="screen__heading">Still open</h2>
        {tasksToDo.length === 0 ? (
          // Not "0 tasks": an empty list here means the last week of daily
          // notes has nothing outstanding in it, which is worth saying plainly.
          <p className="screen__note">Nothing outstanding in the last week of daily notes.</p>
        ) : (
          <ul className="screen__list">
            {tasksToDo.map((row) => (
              <li key={row.id} className="today__task">
                <button
                  type="button"
                  className="today__task-open"
                  title={`Open ${row.when.toLowerCase()}'s note at this line`}
                  onClick={() => {
                    onOpenTask(row.path, row.line)
                  }}
                >
                  <span className="today__box" aria-hidden="true">
                    ☐
                  </span>
                  <span className="today__task-text">{row.text}</span>
                  {row.carried && <span className="today__when">{row.when}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  )
}
