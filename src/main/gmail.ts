import type { MailAttachment, MailThread, ReadThread, ThreadMessage } from '../shared/types'

const THREADS_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/threads'

const MAX_THREADS = 25

const AT_A_TIME = 5

const HEADERS = ['From', 'To', 'Cc', 'Subject', 'Date', 'List-Unsubscribe']

export function inboxQuery(): string {
  return 'in:inbox category:primary -in:chats'
}

export interface MailMessage {
  readonly id: string
  readonly from: string
  readonly to: readonly string[]
  readonly cc: readonly string[]
  readonly subject: string
  readonly snippet: string
  readonly at: number
  readonly bulk: boolean
  readonly unread: boolean
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return null
  return (value as Record<string, unknown>)[key]
}

function stringField(value: unknown, key: string): string | null {
  const found = field(value, key)
  return typeof found === 'string' && found !== '' ? found : null
}

export function headerValue(headers: unknown, name: string): string | null {
  if (!Array.isArray(headers)) return null
  const wanted = name.toLowerCase()
  for (const header of headers as readonly unknown[]) {
    if (stringField(header, 'name')?.toLowerCase() === wanted) {
      return stringField(header, 'value')
    }
  }
  return null
}

export function addressesIn(header: string | null): readonly string[] {
  if (header === null) return []

  const parts: string[] = []
  let current = ''
  let quoted = false
  for (const character of header) {
    if (character === '"') {
      quoted = !quoted
      continue
    }
    if (character === ',' && !quoted) {
      parts.push(current)
      current = ''
      continue
    }
    current += character
  }
  parts.push(current)

  return parts
    .map((part) => {
      const angled = /<([^>]*)>/.exec(part)
      return (angled === null ? part : (angled[1] ?? '')).trim().toLowerCase()
    })
    .filter((address) => address.includes('@'))
}

export function displayName(header: string | null): string {
  if (header === null) return 'Unknown sender'
  const angled = header.indexOf('<')
  if (angled === -1) return header.trim()
  const name = header.slice(0, angled).replaceAll('"', '').trim()
  return name === '' ? (addressesIn(header)[0] ?? header.trim()) : name
}

const BULK_LABELS = new Set([
  'CATEGORY_PROMOTIONS',
  'CATEGORY_SOCIAL',
  'CATEGORY_UPDATES',
  'CATEGORY_FORUMS',
  'SPAM',
  'TRASH',
])

function labelsOf(message: unknown): readonly string[] {
  const labels = field(message, 'labelIds')
  if (!Array.isArray(labels)) return []
  return (labels as readonly unknown[]).filter((each): each is string => typeof each === 'string')
}

export function parseMessage(value: unknown): MailMessage | null {
  const id = stringField(value, 'id')
  if (id === null) return null

  const headers = field(field(value, 'payload'), 'headers')
  const internal = stringField(value, 'internalDate')
  const at = internal === null ? Number.NaN : Number(internal)
  const labels = labelsOf(value)

  return {
    id,
    from: headerValue(headers, 'From') ?? '',
    to: addressesIn(headerValue(headers, 'To')),
    cc: addressesIn(headerValue(headers, 'Cc')),
    subject: headerValue(headers, 'Subject') ?? '',
    snippet: stringField(value, 'snippet') ?? '',
    at: Number.isFinite(at) ? at : 0,
    bulk:
      headerValue(headers, 'List-Unsubscribe') !== null || labels.some((l) => BULK_LABELS.has(l)),
    unread: labels.includes('UNREAD'),
  }
}

export function parseThreadMessages(thread: unknown): readonly MailMessage[] {
  const messages = field(thread, 'messages')
  if (!Array.isArray(messages)) return []
  return (messages as readonly unknown[])
    .flatMap((message) => {
      const parsed = parseMessage(message)
      return parsed === null ? [] : [parsed]
    })
    .sort((a, b) => a.at - b.at)
}

export function needsReply(messages: readonly MailMessage[], me: string): boolean {
  const last = messages.at(-1)
  if (last === undefined) return false

  const mine = me.toLowerCase()
  if (addressesIn(last.from).includes(mine)) return false
  if (last.bulk) return false
  if (!last.to.includes(mine)) return false
  return true
}

export function threadFor(thread: unknown, me: string): MailThread | null {
  const id = stringField(thread, 'id')
  if (id === null) return null

  const messages = parseThreadMessages(thread)
  if (!needsReply(messages, me)) return null

  const last = messages.at(-1)
  if (last === undefined) return null

  return {
    id,
    subject: last.subject === '' ? '(no subject)' : last.subject,
    from: displayName(last.from),
    fromAddress: addressesIn(last.from)[0] ?? '',
    snippet: last.snippet,
    at: new Date(last.at).toISOString(),
    unread: messages.some((message) => message.unread),
    messageCount: messages.length,
  }
}

export function sortThreads(threads: readonly MailThread[]): readonly MailThread[] {
  return [...threads].sort((a, b) => b.at.localeCompare(a.at))
}

export function mailRefusal(status: number, body: string): string {
  const plain =
    status === 403
      ? 'Google refused to hand over the mail (403).'
      : `Google would not hand over the mail (${String(status)}).`

  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return plain
  }
  const message = stringField(field(parsed, 'error'), 'message')
  if (message === null || message.trim() === '') return plain

  const first = message.split('. ')[0] ?? message
  return `${plain.slice(0, -2)}: ${first.trim()}).`
}

async function get(url: string, accessToken: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!response.ok) {
    throw new Error(mailRefusal(response.status, await response.text()))
  }
  return response.json()
}

export function threadIdsFrom(value: unknown): readonly string[] {
  const threads = field(value, 'threads')
  if (!Array.isArray(threads)) return []
  return (threads as readonly unknown[]).flatMap((thread) => {
    const id = stringField(thread, 'id')
    return id === null ? [] : [id]
  })
}

async function inBatches<T, R>(
  items: readonly T[],
  size: number,
  run: (item: T) => Promise<R>,
): Promise<readonly R[]> {
  const done: R[] = []
  for (let at = 0; at < items.length; at += size) {
    done.push(...(await Promise.all(items.slice(at, at + size).map(run))))
  }
  return done
}

export async function fetchWaiting(
  accessToken: string,
  me: string,
): Promise<readonly MailThread[]> {
  const list = new URL(THREADS_ENDPOINT)
  list.searchParams.set('q', inboxQuery())
  list.searchParams.set('maxResults', String(MAX_THREADS))

  const ids = threadIdsFrom(await get(list.toString(), accessToken))

  const fetched = await inBatches(ids, AT_A_TIME, async (id) => {
    const one = new URL(`${THREADS_ENDPOINT}/${id}`)
    one.searchParams.set('format', 'metadata')
    for (const header of HEADERS) one.searchParams.append('metadataHeaders', header)
    return threadFor(await get(one.toString(), accessToken), me)
  })

  return sortThreads(fetched.filter((thread): thread is MailThread => thread !== null))
}

const MAX_BODY = 8_000

export function isThreadId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value)
}

export function decodeBody(data: unknown): string {
  if (typeof data !== 'string' || data === '') return ''
  return Buffer.from(data, 'base64url').toString('utf8')
}

export interface MessageBody {
  readonly text: string
  readonly html: boolean
}

function partsOf(node: unknown): readonly unknown[] {
  const found = field(node, 'parts')
  return Array.isArray(found) ? (found as readonly unknown[]) : []
}

export function bodyIn(payload: unknown): MessageBody | null {
  let plain: string | null = null
  let html: string | null = null

  const visit = (node: unknown): void => {
    if (stringField(node, 'filename') !== null) return

    const mime = stringField(node, 'mimeType')?.toLowerCase() ?? ''
    const text = decodeBody(field(field(node, 'body'), 'data'))
    if (text.trim() !== '') {
      if (mime === 'text/plain') plain ??= text
      else if (mime === 'text/html') html ??= text
    }

    for (const part of partsOf(node)) visit(part)
  }
  visit(payload)

  if (plain !== null) return { text: plain, html: false }
  if (html !== null) return { text: html, html: true }
  return null
}

export function attachmentsIn(payload: unknown): readonly MailAttachment[] {
  const found: MailAttachment[] = []

  const visit = (node: unknown): void => {
    const name = stringField(node, 'filename')
    const inline = headerValue(field(node, 'headers'), 'Content-Id') !== null
    if (name !== null && !inline) {
      const size = field(field(node, 'body'), 'size')
      found.push({
        name,
        mimeType: stringField(node, 'mimeType') ?? 'application/octet-stream',
        bytes: typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0,
      })
    }
    for (const part of partsOf(node)) visit(part)
  }
  visit(payload)

  return found
}

const ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['mdash', '—'],
  ['ndash', '–'],
  ['hellip', '…'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['bull', '•'],
  ['middot', '·'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
  ['deg', '°'],
  ['pound', '£'],
  ['euro', '€'],
])

export function decodeEntities(text: string): string {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole: string, body: string) => {
    if (!body.startsWith('#')) return ENTITIES.get(body.toLowerCase()) ?? whole

    const hex = body[1]?.toLowerCase() === 'x'
    const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10_ff_ff) return whole
    return String.fromCodePoint(code)
  })
}

const BLOCK_END =
  /<\/(p|div|h[1-6]|blockquote|pre|tr|table|ul|ol|section|article|header|footer)\s*>/gi

function tidy(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim()
}

export function textFromHtml(html: string): string {
  const stripped = html
    .replaceAll(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replaceAll(/<!--[\s\S]*?-->/g, ' ')
    .replaceAll(/\s+/g, ' ')

  const broken = stripped
    .replaceAll(/<br\s*\/?>/gi, '\n')
    .replaceAll(/<li\b[^>]*>/gi, '\n- ')
    .replaceAll(/<hr\s*\/?>/gi, '\n\n')
    .replaceAll(BLOCK_END, '\n\n')
    .replaceAll(/<[^>]*>/g, '')

  return tidy(decodeEntities(broken))
}

export function normalisePlain(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll(/[^\S\n]+$/gm, '')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
}

function startsQuote(lines: readonly string[], at: number): boolean {
  const line = lines[at]?.trim() ?? ''
  if (line === '') return false

  if (/^On\b/.test(line)) {
    if (/\bwrote:$/.test(line)) return true
    if ((lines[at + 1]?.trim() ?? '') === 'wrote:') return true
  }
  if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(line)) return true
  if (/^_{10,}$/.test(line)) return true
  if (/^From:\s\S/.test(line)) {
    for (let ahead = at + 1; ahead <= at + 3; ahead += 1) {
      if (/^(Sent|Date|To):\s\S/.test(lines[ahead]?.trim() ?? '')) return true
    }
  }
  return false
}

function quoteRunStart(lines: readonly string[]): number {
  let start = -1
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = lines[at] ?? ''
    if (line.trim() === '') continue
    if (!line.startsWith('>')) break
    start = at
  }
  return start
}

export function withoutQuotedTrailer(text: string): {
  readonly body: string
  readonly quoted: string | null
} {
  const lines = text.split('\n')

  let cut = quoteRunStart(lines)
  for (let at = 0; at < lines.length; at += 1) {
    if (!startsQuote(lines, at)) continue
    if (cut === -1 || at < cut) cut = at
    break
  }
  if (cut <= 0) return { body: text, quoted: null }

  const body = normalisePlain(lines.slice(0, cut).join('\n'))
  const quoted = lines.slice(cut).join('\n').trim()
  if (body === '' || quoted === '') return { body: text, quoted: null }
  return { body, quoted }
}

export function clip(
  text: string,
  limit: number,
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  const breakAt = text.lastIndexOf('\n', limit)
  const at = breakAt > limit / 2 ? breakAt : limit
  return { text: text.slice(0, at).trimEnd(), truncated: true }
}

export function readMessage(value: unknown, me: string): ThreadMessage | null {
  const basic = parseMessage(value)
  if (basic === null) return null

  const payload = field(value, 'payload')
  const found = bodyIn(payload)
  const text =
    found === null ? '' : found.html ? textFromHtml(found.text) : normalisePlain(found.text)
  const split = withoutQuotedTrailer(text)
  const shown = clip(split.body, MAX_BODY)

  return {
    id: basic.id,
    from: displayName(basic.from),
    fromAddress: addressesIn(basic.from)[0] ?? '',
    to: basic.to,
    at: new Date(basic.at).toISOString(),
    body: shown.text,
    quoted: split.quoted,
    converted: found?.html ?? false,
    attachments: attachmentsIn(payload),
    truncated: shown.truncated,
    fromMe: addressesIn(basic.from).includes(me.toLowerCase()),
  }
}

export function readThread(thread: unknown, me: string): ReadThread | null {
  const id = stringField(thread, 'id')
  if (id === null) return null

  const raw = field(thread, 'messages')
  const messages = (Array.isArray(raw) ? (raw as readonly unknown[]) : [])
    .flatMap((message) => {
      const read = readMessage(message, me)
      return read === null ? [] : [read]
    })
    .sort((a, b) => a.at.localeCompare(b.at))

  const subject = parseThreadMessages(thread)[0]?.subject ?? ''
  return { id, subject: subject === '' ? '(no subject)' : subject, messages }
}

export async function fetchThread(
  accessToken: string,
  threadId: string,
  me: string,
): Promise<ReadThread> {
  if (!isThreadId(threadId)) throw new Error('That is not a thread Bureau can ask for.')

  const one = new URL(`${THREADS_ENDPOINT}/${threadId}`)
  one.searchParams.set('format', 'full')

  const thread = readThread(await get(one.toString(), accessToken), me)
  if (thread === null) throw new Error('Google returned something that was not a thread.')
  return thread
}
