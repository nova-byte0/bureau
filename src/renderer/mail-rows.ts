/**
 * How the mail list reads, decided here rather than inside the view.
 *
 * The same reason as `today-rows.ts`: the cases that go wrong on a list like
 * this are the empty one, the one-item one and the stale one, and a component
 * cannot be asked whether it forgot any of them.
 */

import type { MailThread, ThreadMessage } from '../shared/types'
import { gmailThreadKey } from '../shared/types'

export interface MailRow {
  readonly id: string
  /** The thread itself, so clicking a row can ask for it. */
  readonly thread: MailThread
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
    thread,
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

/* ---- reading one thread -------------------------------------------------- */

/** Characters of a closed message shown as its first line. */
const PREVIEW = 120

/** A file on a message, named and sized. Nothing here is clickable. */
export interface AttachmentRow {
  readonly name: string
  /** Empty when Gmail did not say how big it is. */
  readonly size: string
}

/** One message of a thread, as the reading view shows it. */
export interface ThreadRow {
  readonly id: string
  /** "You" for your own, so a thread reads as a conversation. */
  readonly from: string
  readonly fromAddress: string
  readonly when: string
  readonly body: string
  /** The first line of it, for when the message is closed. */
  readonly preview: string
  readonly quoted: string | null
  readonly attachments: readonly AttachmentRow[]
  readonly converted: boolean
  readonly truncated: boolean
  readonly fromMe: boolean
  /** Whether it starts open. The last one does; the rest are a line each. */
  readonly open: boolean
}

/**
 * A size you can read, at the precision anyone cares about.
 *
 * Nobody has ever needed the third significant figure of an attachment.
 */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${String(Math.round(bytes))} bytes`

  const kb = bytes / 1024
  if (kb < 1024) return `${String(Math.round(kb))} KB`

  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : String(Math.round(mb))} MB`
}

/**
 * When a message arrived, inside a thread you are reading.
 *
 * The list says "Yesterday" because the question there is which day. Here the
 * question is the order things were said in, so the clock comes too.
 */
export function stampLabel(iso: string, now: Date): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''

  const day = arrivedLabel(iso, now)
  if (sameDay(at, now)) return day
  return `${day}, ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
}

/** The first line with anything on it, short enough to sit on one row. */
function firstLine(body: string): string {
  const line =
    body
      .split('\n')
      .find((each) => each.trim() !== '')
      ?.trim() ?? ''
  return line.length > PREVIEW ? `${line.slice(0, PREVIEW).trimEnd()}…` : line
}

/**
 * A thread, as rows.
 *
 * The last message is the one you came to read, so it is the one that is open.
 * Everything before it is a line you can click, which is what makes a thread
 * of nine readable at all. A thread of one — most of them — is simply the
 * message, with nothing to click and nothing collapsed.
 */
export function threadRows(messages: readonly ThreadMessage[], now: Date): readonly ThreadRow[] {
  return messages.map((message, at) => ({
    id: message.id,
    from: message.fromMe ? 'You' : message.from,
    fromAddress: message.fromAddress,
    when: stampLabel(message.at, now),
    body: message.body,
    preview: firstLine(message.body),
    quoted: message.quoted,
    attachments: message.attachments.map((file) => ({
      name: file.name,
      size: fileSize(file.bytes),
    })),
    converted: message.converted,
    truncated: message.truncated,
    fromMe: message.fromMe,
    open: at === messages.length - 1,
  }))
}

/** One line above a thread: how much of it there is, and who has been talking. */
export function threadSummary(rows: readonly ThreadRow[]): string {
  if (rows.length === 0) return 'There is nothing in this thread.'

  const names = [...new Set(rows.map((row) => row.from))]
  const count = rows.length === 1 ? 'One message' : `${String(rows.length)} messages`
  return `${count} · ${names.join(', ')}`
}

/**
 * Has a note already claimed this thread?
 *
 * Out here rather than in the view for the reason the rest of this file is:
 * the button says "Note" or "Open note" depending on the answer, and getting
 * the key wrong would silently give you the wrong word forever — the kind of
 * mistake a component cannot be asked about.
 */
export function threadHasNote(threadId: string, claims: Readonly<Record<string, string>>): boolean {
  return claims[gmailThreadKey(threadId)] !== undefined
}

/**
 * The thread at Google, for the things Bureau deliberately does not do.
 *
 * `authuser` rather than the `/u/0/` Gmail puts in the address bar, which
 * means "whichever account you happened to sign in to first" and is a
 * different mailbox on a different machine.
 */
export function gmailLink(threadId: string, email: string): string {
  const account = email === '' ? '' : `?authuser=${encodeURIComponent(email)}`
  return `https://mail.google.com/mail/${account}#all/${threadId}`
}

/** Lines of a quoted message kept, before it stops being context and starts being a copy. */
const QUOTE_LINES = 40

/**
 * A message, as it reads quoted underneath a draft.
 *
 * Markdown's own quote syntax, so the note renders it as a quotation and the
 * live preview draws the bar down its left edge — the same thing you would
 * have typed if you had pasted it in yourself.
 *
 * Built here rather than in main because the window already has the thread on
 * screen and already knows how a message reads: who it was from and when, in
 * the words the rest of this file chose.
 */
export function quotedMessage(row: ThreadRow): string {
  const who = row.fromMe ? 'You' : row.from
  const heading = row.when === '' ? who : `${who} · ${row.when}`

  const lines = row.body.split('\n')
  const kept = lines.slice(0, QUOTE_LINES)
  if (lines.length > kept.length) kept.push('…')

  return [heading, '', ...kept].map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
}

/**
 * The message a reply is answering: the last one, unless it is yours.
 *
 * A thread you spoke last in is one you are adding to rather than answering,
 * and quoting your own words back at yourself is no help. So the last message
 * somebody else wrote is the one that goes under the draft.
 */
export function messageToAnswer(rows: readonly ThreadRow[]): ThreadRow | null {
  return [...rows].reverse().find((row) => !row.fromMe) ?? rows.at(-1) ?? null
}
