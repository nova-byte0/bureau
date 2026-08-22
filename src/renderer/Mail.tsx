import { useState } from 'react'
import type { ReactElement } from 'react'
import type { GoogleStatus, MailConversation, MailInbox, MailThread } from '../shared/types'
import {
  gmailLink,
  mailRows,
  mailSummary,
  messageToAnswer,
  quotedMessage,
  threadHasNote,
  threadRows,
  threadSummary,
} from './mail-rows'

/**
 * What is waiting on a reply from you, and the thread you opened out of it.
 *
 * Still read-only and still derived: nothing here is stored, nothing here can
 * change anything at Google, and closing it loses a view rather than data.
 * There is no archive, no mark-as-read and no reply — reading has to be boring
 * before any of that is worth having.
 *
 * Reading a thread does not mark it read, because the scope cannot and because
 * the list was never built on unread in the first place. The one way out to
 * Google is the ↗, which exists for exactly the things Bureau does not do.
 */
export function Mail({
  status,
  inbox,
  loading,
  now,
  reading,
  conversation,
  threadLoading,
  threadNotes,
  onRefresh,
  onConnect,
  onOpenThread,
  onCloseThread,
  onOpenThreadNote,
  onDraftReply,
  onOpenLink,
}: {
  readonly status: GoogleStatus
  readonly inbox: MailInbox | null
  readonly loading: boolean
  /** Passed in rather than read here, so what is shown is a function of it. */
  readonly now: Date
  /** The row you clicked, so the header can say what is opening. */
  readonly reading: MailThread | null
  readonly conversation: MailConversation | null
  readonly threadLoading: boolean
  /** Which threads already have a note, so the button can say which it will do. */
  readonly threadNotes: Readonly<Record<string, string>>
  readonly onRefresh: () => void
  readonly onConnect: () => void
  readonly onOpenThread: (thread: MailThread) => void
  readonly onCloseThread: () => void
  readonly onOpenThreadNote: (thread: MailThread) => void
  readonly onDraftReply: (thread: MailThread, quote: string) => void
  readonly onOpenLink: (url: string) => void
}): ReactElement {
  const account = status.state === 'connected' ? status.email : ''

  if (reading !== null) {
    return (
      // Keyed on the thread, so opening another one starts with the same
      // messages folded away rather than with the last thread's left open.
      <ThreadPane
        key={reading.id}
        thread={reading}
        conversation={conversation}
        loading={threadLoading}
        now={now}
        account={account}
        hasNote={threadHasNote(reading.id, threadNotes)}
        onClose={onCloseThread}
        onOpenNote={onOpenThreadNote}
        onDraftReply={onDraftReply}
        onOpenLink={onOpenLink}
      />
    )
  }

  const rows = inbox?.state === 'threads' ? mailRows(inbox.threads, now) : []

  return (
    <section className="screen">
      <header className="screen__head">
        <div>
          <h1 className="screen__date">Waiting on you</h1>
          {inbox?.state === 'threads' && <p className="screen__summary">{mailSummary(rows)}</p>}
        </div>
        {status.state === 'connected' && inbox?.state !== 'unauthorised' && (
          <button type="button" className="button" onClick={onRefresh} disabled={loading}>
            {loading ? 'Looking…' : 'Refresh'}
          </button>
        )}
      </header>

      {status.state !== 'connected' ? (
        <p className="screen__note">
          Bureau is not reading any mail yet.{' '}
          {status.state === 'unconfigured' ? (
            <>Settings is where you put the Google client id it needs.</>
          ) : (
            <button
              type="button"
              className="button button--quiet screen__inline"
              onClick={onConnect}
            >
              Connect an account
            </button>
          )}
        </p>
      ) : inbox === null ? (
        <p className="screen__note">Looking…</p>
      ) : inbox.state === 'unauthorised' ? (
        // Not a failure: the account works, and reading mail was simply never
        // agreed to. It wants a button rather than an apology.
        <p className="screen__note">
          This account is connected, but has not been asked about mail yet. Reconnecting will ask
          for permission to read it.{' '}
          <button type="button" className="button button--quiet screen__inline" onClick={onConnect}>
            Reconnect
          </button>
        </p>
      ) : inbox.state === 'error' ? (
        <p className="screen__note screen__note--failed">{inbox.message}</p>
      ) : rows.length === 0 ? (
        <p className="screen__note">
          Nothing is waiting on a reply. The inbox is somebody else&rsquo;s problem.
        </p>
      ) : (
        <ul className="screen__list">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={row.unread ? 'mail mail--unread' : 'mail'}
                title="Read this thread"
                onClick={() => {
                  onOpenThread(row.thread)
                }}
              >
                <span className="mail__who">
                  <span className="mail__from">{row.from}</span>
                  <span className="mail__when">{row.when}</span>
                </span>
                <span className="mail__what">
                  <span className="mail__subject">{row.subject}</span>
                  <span className="mail__snippet">{row.snippet}</span>
                </span>
                {row.replies !== null && <span className="mail__replies">{row.replies}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * One thread, read here rather than at Google.
 *
 * Which messages are open is decided in `mail-rows.ts` and only *changed*
 * here: this holds the ids you have since clicked, and a row is open when the
 * two disagree. Same for the quoted text — what was cut is carried all the way
 * through and revealed on a click, never fetched again.
 */
function ThreadPane({
  thread,
  conversation,
  loading,
  now,
  account,
  hasNote,
  onClose,
  onOpenNote,
  onDraftReply,
  onOpenLink,
}: {
  readonly thread: MailThread
  readonly conversation: MailConversation | null
  readonly loading: boolean
  readonly now: Date
  readonly account: string
  readonly hasNote: boolean
  readonly onClose: () => void
  readonly onOpenNote: (thread: MailThread) => void
  readonly onDraftReply: (thread: MailThread, quote: string) => void
  readonly onOpenLink: (url: string) => void
}): ReactElement {
  const [toggled, setToggled] = useState<readonly string[]>([])
  const [revealed, setRevealed] = useState<readonly string[]>([])

  const rows = conversation?.state === 'thread' ? threadRows(conversation.thread.messages, now) : []
  const subject = conversation?.state === 'thread' ? conversation.thread.subject : thread.subject

  return (
    <section className="screen">
      <header className="screen__head">
        <div>
          <button type="button" className="button button--quiet thread__back" onClick={onClose}>
            ← Waiting on you
          </button>
          <h1 className="screen__date">{subject}</h1>
          {rows.length > 0 && <p className="screen__summary">{threadSummary(rows)}</p>}
        </div>
        <span className="thread__actions">
          <button
            type="button"
            className="screen__note-link"
            title="Write the reply in a note. Bureau cannot send it, and never will."
            disabled={rows.length === 0}
            onClick={() => {
              const answering = messageToAnswer(rows)
              onDraftReply(thread, answering === null ? '' : quotedMessage(answering))
            }}
          >
            Draft a reply
          </button>
          <button
            type="button"
            className={hasNote ? 'screen__note-link screen__note-link--has' : 'screen__note-link'}
            title={hasNote ? 'Open the note about this thread' : 'Write a note about this thread'}
            onClick={() => {
              onOpenNote(thread)
            }}
          >
            {hasNote ? 'Open note' : 'Note'}
          </button>
          <button
            type="button"
            className="screen__open"
            title="Open this thread in Gmail"
            onClick={() => {
              onOpenLink(gmailLink(thread.id, account))
            }}
          >
            ↗
          </button>
        </span>
      </header>

      {loading || conversation === null ? (
        <p className="screen__note">Opening…</p>
      ) : conversation.state === 'unauthorised' ? (
        <p className="screen__note">
          This account has not been asked about mail yet, so there is nothing to read here.
        </p>
      ) : conversation.state === 'error' ? (
        <p className="screen__note screen__note--failed">{conversation.message}</p>
      ) : rows.length === 0 ? (
        <p className="screen__note">There is nothing in this thread.</p>
      ) : (
        <ol className="screen__list">
          {rows.map((row) => {
            const open = row.open !== toggled.includes(row.id)
            return (
              <li key={row.id} className={open ? 'thread thread--open' : 'thread'}>
                <button
                  type="button"
                  className="thread__head"
                  title={open ? 'Fold this message away' : 'Read this message'}
                  onClick={() => {
                    setToggled((ids) =>
                      ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id],
                    )
                  }}
                >
                  <span className="thread__from">{row.from}</span>
                  {open ? (
                    <span className="thread__address">{row.fromAddress}</span>
                  ) : (
                    <span className="thread__preview">{row.preview}</span>
                  )}
                  <span className="thread__when">{row.when}</span>
                </button>

                {open && (
                  <div className="thread__body">
                    {row.body === '' ? (
                      <p className="thread__aside">There is no text in this message.</p>
                    ) : (
                      <p className="thread__text">{row.body}</p>
                    )}

                    {row.truncated && (
                      <p className="thread__aside">Cut short here. The rest of it is at Google.</p>
                    )}
                    {row.converted && (
                      <p className="thread__aside">
                        This arrived as HTML. Bureau is showing the text of it.
                      </p>
                    )}

                    {row.attachments.length > 0 && (
                      <ul className="thread__files">
                        {row.attachments.map((file, index) => (
                          <li key={`${row.id}:${String(index)}`} className="thread__file">
                            <span className="thread__file-name">{file.name}</span>
                            {file.size !== '' && (
                              <span className="thread__file-size">{file.size}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {row.quoted !== null &&
                      (revealed.includes(row.id) ? (
                        <p className="thread__quoted">{row.quoted}</p>
                      ) : (
                        <button
                          type="button"
                          className="button button--quiet thread__reveal"
                          onClick={() => {
                            setRevealed((ids) => [...ids, row.id])
                          }}
                        >
                          Show quoted text
                        </button>
                      ))}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
