import type { ReactElement } from 'react'
import type { GoogleStatus, TodayEvents } from '../shared/types'
import { eventRows, todayLabel, todaySummary } from './today-rows'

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
  loading,
  now,
  onRefresh,
  onConnect,
  onOpenLink,
}: {
  readonly status: GoogleStatus
  readonly today: TodayEvents | null
  readonly loading: boolean
  /** Passed in rather than read here, so what is shown is a pure function of it. */
  readonly now: Date
  readonly onRefresh: () => void
  readonly onConnect: () => void
  readonly onOpenLink: (url: string) => void
}): ReactElement {
  const rows = today?.state === 'events' ? eventRows(today.events, now) : []

  return (
    <section className="today">
      <header className="today__head">
        <div>
          <h1 className="today__date">{todayLabel(now)}</h1>
          {today?.state === 'events' && <p className="today__summary">{todaySummary(rows)}</p>}
        </div>
        {status.state === 'connected' && (
          <button type="button" className="button" onClick={onRefresh} disabled={loading}>
            {loading ? 'Looking…' : 'Refresh'}
          </button>
        )}
      </header>

      {status.state !== 'connected' ? (
        <p className="today__note">
          Bureau is not reading a calendar yet.{' '}
          {status.state === 'unconfigured' ? (
            <>There is no Google client id in the config file.</>
          ) : (
            <button
              type="button"
              className="button button--quiet today__inline"
              onClick={onConnect}
            >
              Connect one
            </button>
          )}
        </p>
      ) : today === null ? (
        <p className="today__note">Looking…</p>
      ) : today.state === 'error' ? (
        // Nothing is cached, so there is no yesterday to fall back to. Saying
        // so is the honest answer and the one that cannot mislead.
        <p className="today__note today__note--failed">{today.message}</p>
      ) : rows.length === 0 ? (
        <p className="today__note">Nothing is booked. The day is yours.</p>
      ) : (
        <ol className="today__list">
          {rows.map((row) => (
            <li key={row.id} className={`today__event today__event--${row.phase}`}>
              <span className="today__time">{row.time}</span>
              <span className="today__what">
                <span className="today__title">{row.title}</span>
                {row.location !== null && <span className="today__where">{row.location}</span>}
              </span>
              {row.url !== null && (
                <button
                  type="button"
                  className="today__open"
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
    </section>
  )
}
