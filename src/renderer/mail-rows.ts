/**
 * How the mail list reads, decided here rather than inside the view.
 *
 * The same reason as `today-rows.ts`: the cases that go wrong on a list like
 * this are the empty one, the one-item one and the stale one, and a component
 * cannot be asked whether it forgot any of them.
 */

import type { MailThread } from '../shared/types'

export interface MailRow {
  readonly id: string
  readonly subject: string
  readonly from: string
  readonly snippet: string
  /** "09:14" today, "Yesterday", a weekday this week, a date beyond that. */
  readonly when: string
  readonly unread: boolean
  /** Null for a thread of one, which is most of them. */
  readonly replies: string | null
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/**
 * When it arrived, at the precision that is useful.
 *
 * A time for today, because "did that come in before or after the meeting" is
 * a real question. A weekday for this week. A date beyond that, because by
 * then the day of the week tells you nothing.
 */
export function arrivedLabel(iso: string, now: Date): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''

  if (sameDay(at, now)) return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(at, yesterday)) return 'Yesterday'

  const daysAgo = (now.getTime() - at.getTime()) / 86_400_000
  if (daysAgo < 7 && daysAgo > 0) return at.toLocaleDateString([], { weekday: 'long' })

  return at.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export function mailRows(threads: readonly MailThread[], now: Date): readonly MailRow[] {
  return threads.map((thread) => ({
    id: thread.id,
    subject: thread.subject,
    from: thread.from,
    snippet: thread.snippet,
    when: arrivedLabel(thread.at, now),
    unread: thread.unread,
    // "1 message" is a fact nobody needs. A count only earns its place when it
    // means the thread has been going on without you.
    replies: thread.messageCount > 1 ? `${String(thread.messageCount)} messages` : null,
  }))
}

/**
 * One line above the list: what it amounts to.
 *
 * Empty is the important case and it is good news, so it says so rather than
 * reporting zero of something.
 */
export function mailSummary(rows: readonly MailRow[]): string {
  if (rows.length === 0) return 'Nothing is waiting on you.'
  if (rows.length === 1) return 'One thread is waiting on a reply.'
  return `${String(rows.length)} threads are waiting on a reply.`
}
