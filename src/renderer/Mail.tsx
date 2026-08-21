import type { ReactElement } from 'react'
import type { GoogleStatus, MailInbox } from '../shared/types'
import { mailRows, mailSummary } from './mail-rows'

/**
 * What is waiting on a reply from you.
 *
 * Derived and read-only, like Today: nothing here is stored, nothing here can
 * change anything at Google, and closing it loses a view rather than data.
 * There is no archive, no mark-as-read and no reply — reading has to be boring
 * before any of that is worth having.
 */
export function Mail({
  status,
  inbox,
  loading,
  now,
  onRefresh,
  onConnect,
}: {
  readonly status: GoogleStatus
  readonly inbox: MailInbox | null
  readonly loading: boolean
  /** Passed in rather than read here, so what is shown is a function of it. */
  readonly now: Date
  readonly onRefresh: () => void
  readonly onConnect: () => void
}): ReactElement {
  const rows = inbox?.state === 'threads' ? mailRows(inbox.threads, now) : []

  return (
    <section className="today">
      <header className="today__head">
        <div>
          <h1 className="today__date">Waiting on you</h1>
          {inbox?.state === 'threads' && <p className="today__summary">{mailSummary(rows)}</p>}
        </div>
        {status.state === 'connected' && inbox?.state !== 'unauthorised' && (
          <button type="button" className="button" onClick={onRefresh} disabled={loading}>
            {loading ? 'Looking…' : 'Refresh'}
          </button>
        )}
      </header>

      {status.state !== 'connected' ? (
        <p className="today__note">
          Bureau is not reading any mail yet.{' '}
          {status.state === 'unconfigured' ? (
            <>There is no Google client id in the config file.</>
          ) : (
            <button
              type="button"
              className="button button--quiet today__inline"
              onClick={onConnect}
            >
              Connect an account
            </button>
          )}
        </p>
      ) : inbox === null ? (
        <p className="today__note">Looking…</p>
      ) : inbox.state === 'unauthorised' ? (
        // Not a failure: the account works, and reading mail was simply never
        // agreed to. It wants a button rather than an apology.
        <p className="today__note">
          This account is connected, but has not been asked about mail yet. Reconnecting will ask
          for permission to read it.{' '}
          <button type="button" className="button button--quiet today__inline" onClick={onConnect}>
            Reconnect
          </button>
        </p>
      ) : inbox.state === 'error' ? (
        <p className="today__note today__note--failed">{inbox.message}</p>
      ) : rows.length === 0 ? (
        <p className="today__note">
          Nothing is waiting on a reply. The inbox is somebody else&rsquo;s problem.
        </p>
      ) : (
        <ul className="today__list">
          {rows.map((row) => (
            <li key={row.id} className={row.unread ? 'mail mail--unread' : 'mail'}>
              <span className="mail__who">
                <span className="mail__from">{row.from}</span>
                <span className="mail__when">{row.when}</span>
              </span>
              <span className="mail__what">
                <span className="mail__subject">{row.subject}</span>
                <span className="mail__snippet">{row.snippet}</span>
              </span>
              {row.replies !== null && <span className="mail__replies">{row.replies}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
