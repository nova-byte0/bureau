import type { MailThread, ThreadMessage } from '../shared/types'
import { gmailThreadKey, sameDay } from '../shared/types'

export interface MailRow {
  readonly id: string
  readonly thread: MailThread
  readonly subject: string
  readonly from: string
  readonly snippet: string
  readonly when: string
  readonly unread: boolean
  readonly replies: string | null
}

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
    replies: thread.messageCount > 1 ? `${String(thread.messageCount)} messages` : null,
  }))
}

export function mailSummary(rows: readonly MailRow[]): string {
  if (rows.length === 0) return 'Nothing is waiting on you.'
  if (rows.length === 1) return 'One thread is waiting on a reply.'
  return `${String(rows.length)} threads are waiting on a reply.`
}

const PREVIEW = 120

export interface AttachmentRow {
  readonly name: string
  readonly size: string
}

export interface ThreadRow {
  readonly id: string
  readonly from: string
  readonly fromAddress: string
  readonly when: string
  readonly body: string
  readonly preview: string
  readonly quoted: string | null
  readonly attachments: readonly AttachmentRow[]
  readonly converted: boolean
  readonly truncated: boolean
  readonly fromMe: boolean
  readonly open: boolean
}

export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${String(Math.round(bytes))} bytes`

  const kb = bytes / 1024
  if (kb < 1024) return `${String(Math.round(kb))} KB`

  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : String(Math.round(mb))} MB`
}

export function stampLabel(iso: string, now: Date): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''

  const day = arrivedLabel(iso, now)
  if (sameDay(at, now)) return day
  return `${day}, ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
}

function firstLine(body: string): string {
  const line =
    body
      .split('\n')
      .find((each) => each.trim() !== '')
      ?.trim() ?? ''
  return line.length > PREVIEW ? `${line.slice(0, PREVIEW).trimEnd()}…` : line
}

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

export function threadSummary(rows: readonly ThreadRow[]): string {
  if (rows.length === 0) return 'There is nothing in this thread.'

  const names = [...new Set(rows.map((row) => row.from))]
  const count = rows.length === 1 ? 'One message' : `${String(rows.length)} messages`
  return `${count} · ${names.join(', ')}`
}

export function threadHasNote(threadId: string, claims: Readonly<Record<string, string>>): boolean {
  return claims[gmailThreadKey(threadId)] !== undefined
}

export function gmailLink(threadId: string, email: string): string {
  const account = email === '' ? '' : `?authuser=${encodeURIComponent(email)}`
  return `https://mail.google.com/mail/${account}#all/${threadId}`
}

const QUOTE_LINES = 40

export function quotedMessage(row: ThreadRow): string {
  const who = row.fromMe ? 'You' : row.from
  const heading = row.when === '' ? who : `${who} · ${row.when}`

  const lines = row.body.split('\n')
  const kept = lines.slice(0, QUOTE_LINES)
  if (lines.length > kept.length) kept.push('…')

  return [heading, '', ...kept].map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
}

export function messageToAnswer(rows: readonly ThreadRow[]): ThreadRow | null {
  return [...rows].reverse().find((row) => !row.fromMe) ?? rows.at(-1) ?? null
}
