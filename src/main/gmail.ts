/**
 * Gmail, read-only. What is waiting for an answer from you.
 *
 * A second file rather than more of google.ts, which is already the OAuth
 * flow, the token storage and the calendar. Still one provider and still no
 * `connectors/` folder — the account, the consent and the refresh all live
 * next door and are imported, not repeated.
 *
 * Read-only means read-only. There is no send, no draft, no archive and no
 * label change anywhere in this file, and the scope Google grants would refuse
 * them if there were. Opening a thread therefore does not mark it read, which
 * is a consequence rather than an oversight.
 *
 * The decision this milestone turns on — whether a thread is waiting on you —
 * is a set of small pure functions with tests, not a condition buried inside a
 * fetch. It is also the part most likely to be wrong in a way you only notice
 * as a vague sense that the list is not to be trusted.
 */

import type { MailAttachment, MailThread, ReadThread, ThreadMessage } from '../shared/types'

const THREADS_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/threads'

/** Threads asked for at once. A triage list you scroll is not a triage list. */
const MAX_THREADS = 25

/** Fetches in flight at once, so twenty-five threads is not twenty-five waits. */
const AT_A_TIME = 5

/** The headers worth asking for. Anything not here is never fetched. */
const HEADERS = ['From', 'To', 'Cc', 'Subject', 'Date', 'List-Unsubscribe']

/**
 * What Gmail can filter before we ever see it.
 *
 * `category:primary` is Gmail's own sorting doing the heavy lifting on bulk
 * mail; the List-Unsubscribe check afterwards catches what it misses. Asking
 * the server first means the twenty-five threads we fetch in full are
 * twenty-five plausible ones rather than twenty-five newsletters.
 */
export function inboxQuery(): string {
  return 'in:inbox category:primary -in:chats'
}

/** One message, reduced to what the rule and the list actually need. */
export interface MailMessage {
  readonly id: string
  readonly from: string
  readonly to: readonly string[]
  readonly cc: readonly string[]
  readonly subject: string
  readonly snippet: string
  /** Epoch milliseconds, from Gmail's own internalDate. */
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

/** A named header out of Gmail's list-of-pairs shape. Case-insensitive. */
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

/**
 * The addresses in a header, lowercased.
 *
 * `Jane Doe <jane@example.com>, bob@example.com` is two addresses. Splitting
 * on commas is wrong in general — a display name may contain one — so quoted
 * names are stepped over rather than split inside.
 */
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

/** The name in front of an address, or the address when there is none. */
export function displayName(header: string | null): string {
  if (header === null) return 'Unknown sender'
  const angled = header.indexOf('<')
  if (angled === -1) return header.trim()
  const name = header.slice(0, angled).replaceAll('"', '').trim()
  return name === '' ? (addressesIn(header)[0] ?? header.trim()) : name
}

/** Gmail's own categories for mail nobody is waiting on an answer to. */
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
    // A List-Unsubscribe header is a machine saying so itself: this went to a
    // list, and nobody is sitting at the other end of it waiting.
    bulk:
      headerValue(headers, 'List-Unsubscribe') !== null || labels.some((l) => BULK_LABELS.has(l)),
    unread: labels.includes('UNREAD'),
  }
}

/** Every message of a thread, oldest first, however Gmail returned them. */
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

/**
 * Is this thread waiting on you?
 *
 * Four clauses, and each one is a claim that can be wrong on its own:
 *
 *   - the last word was not yours. A thread you answered last is a thread the
 *     other person owes you, not the reverse.
 *   - it was addressed to you, not merely copied to you. Being in Cc is being
 *     told, not being asked.
 *   - it is not bulk. A List-Unsubscribe header is a machine saying so itself.
 *   - there is a thread at all.
 *
 * Deliberately not a clause: unread. Unread is a state you change by glancing
 * at something, and a list that empties itself when you look at it is not a
 * list of what needs answering.
 */
export function needsReply(messages: readonly MailMessage[], me: string): boolean {
  const last = messages.at(-1)
  if (last === undefined) return false

  const mine = me.toLowerCase()
  if (addressesIn(last.from).includes(mine)) return false
  if (last.bulk) return false
  if (!last.to.includes(mine)) return false
  return true
}

/** A thread reduced to the row it becomes, or null if it is not waiting on you. */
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

/** Newest first: the thing you have not answered longest is not the urgent one. */
export function sortThreads(threads: readonly MailThread[]): readonly MailThread[] {
  return [...threads].sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Why Gmail said no, in its own words where it gave any.
 *
 * A 403 was read as "you have not granted mail access", which is one cause and
 * not the only one: the Gmail API switched off in the Google Cloud project
 * answers 403 as well. The two need opposite things done about them — one is a
 * consent screen, the other is a console — and telling somebody to reconnect
 * when reconnecting cannot help is worse than saying nothing.
 *
 * Google's error body describes its own refusal and holds nothing of yours.
 * Only the first sentence is kept: the rest is a link to the console and a
 * request id, and the first sentence is the part that says which problem it is.
 */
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

/** The thread ids Gmail thinks are worth looking at, before our own rule runs. */
export function threadIdsFrom(value: unknown): readonly string[] {
  const threads = field(value, 'threads')
  if (!Array.isArray(threads)) return []
  return (threads as readonly unknown[]).flatMap((thread) => {
    const id = stringField(thread, 'id')
    return id === null ? [] : [id]
  })
}

/** Run a handful at a time rather than all at once or one after another. */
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

/**
 * The threads waiting on a reply.
 *
 * Two rounds, which is how Gmail's API works: the ids, then each thread's
 * headers. Only the headers named above are ever requested — no bodies leave
 * Google, and none arrive here beyond the snippet Gmail puts in the list.
 */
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

/* ---- reading one thread --------------------------------------------------
 *
 * Everything above answers "what is waiting on me" out of headers alone. What
 * follows is the only place in Bureau where the text of a message leaves
 * Google, and it happens because you clicked a row.
 */

/** Characters of one message shown before it is cut short. */
const MAX_BODY = 8_000

/**
 * A Gmail id, checked before it goes into a URL.
 *
 * The window is our own code, but a thread id crosses the bridge and is
 * interpolated into a request, which makes it input like any other. Gmail's
 * ids are hexadecimal; this allows the wider base64url alphabet and nothing
 * else, so no id can smuggle in a path segment or a query of its own.
 */
export function isThreadId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value)
}

/** Gmail hands bodies over base64url encoded. */
export function decodeBody(data: unknown): string {
  if (typeof data !== 'string' || data === '') return ''
  return Buffer.from(data, 'base64url').toString('utf8')
}

/** The text of a message, and whether it had to be flattened out of HTML. */
export interface MessageBody {
  readonly text: string
  readonly html: boolean
}

function partsOf(node: unknown): readonly unknown[] {
  const found = field(node, 'parts')
  return Array.isArray(found) ? (found as readonly unknown[]) : []
}

/**
 * The text of a message, out of the tree of parts Gmail models one as.
 *
 * Plain text is preferred wherever in the tree it sits, and HTML is the
 * fallback rather than the other way round: `multipart/alternative` puts the
 * HTML last and both parts say the same thing.
 *
 * Two things do not count as a body. A part with a filename is an attachment,
 * along with everything nested inside it — a forwarded `.eml` is a file
 * somebody sent, not this message. And a part that decodes to nothing is not
 * one either: mailers that send an empty `text/plain` beside a real
 * `text/html` are common, and preferring the empty one would show an empty
 * message and call it the truth.
 */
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

/**
 * The files on a message.
 *
 * A part with both a filename and a Content-Id is an image the HTML refers to
 * — a signature logo, nine times in ten — and listing it as an attachment is
 * noise of exactly the kind that makes a list not worth reading. Everything
 * else with a name is something somebody meant to send you.
 */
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

/**
 * The entities worth knowing by name. Everything numeric is handled below.
 *
 * A short list on purpose. This is not an HTML parser and does not want to
 * become one: anything missing survives as the text somebody wrote, which is
 * a far better failure than a dependency.
 */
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

/** `&amp;` and `&#8212;` back into the characters they stand for. */
export function decodeEntities(text: string): string {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole: string, body: string) => {
    if (!body.startsWith('#')) return ENTITIES.get(body.toLowerCase()) ?? whole

    const hex = body[1]?.toLowerCase() === 'x'
    const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10_ff_ff) return whole
    return String.fromCodePoint(code)
  })
}

/** Where a block ends, a line ends. */
const BLOCK_END =
  /<\/(p|div|h[1-6]|blockquote|pre|tr|table|ul|ol|section|article|header|footer)\s*>/gi

/** Whitespace, tidied. HTML collapses it, so this does too. */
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

/**
 * An HTML message, flattened into the text of it.
 *
 * Not a renderer and not a sanitiser — there is nothing here to sanitise,
 * because nothing downstream will ever treat this as markup. The window puts
 * it in a text node, exactly as it does with your own notes. That is the rule
 * the architecture already sets, and mail does not get an exception to it.
 *
 * What falls out of that rule is the best privacy property in the app: remote
 * images are dropped here along with every other tag, so the tracking pixel in
 * a message is never fetched and the sender never learns that you read it.
 *
 * Entities are decoded last, once every tag is gone. Decoding first would turn
 * an escaped `&lt;script&gt;` — somebody writing *about* a script tag, exactly
 * as a note might — into one that this pass then strips.
 *
 * The line breaks in the source are collapsed before anything else, because in
 * HTML they are whitespace and nothing more: every line in the result is one
 * the markup actually asked for. The cost is that a `<pre>` block loses its
 * shape, which is the honest trade for not writing an HTML parser — a message
 * that is really a listing is one to read at Google, and the ↗ is there.
 */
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

/** Plain text arrives as it was written. Only the line endings are ours. */
export function normalisePlain(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll(/[^\S\n]+$/gm, '')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
}

/** Does the quoted thread start on this line? */
function startsQuote(lines: readonly string[], at: number): boolean {
  const line = lines[at]?.trim() ?? ''
  if (line === '') return false

  // "On Friday, Jane Doe <jane@example.com> wrote:", which mailers wrap.
  if (/^On\b/.test(line)) {
    if (/\bwrote:$/.test(line)) return true
    if ((lines[at + 1]?.trim() ?? '') === 'wrote:') return true
  }
  if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(line)) return true
  // Outlook's rule, drawn in underscores above the headers it repeats.
  if (/^_{10,}$/.test(line)) return true
  if (/^From:\s\S/.test(line)) {
    for (let ahead = at + 1; ahead <= at + 3; ahead += 1) {
      if (/^(Sent|Date|To):\s\S/.test(lines[ahead]?.trim() ?? '')) return true
    }
  }
  return false
}

/** The top of the run of `>` lines that reaches the end, or -1. */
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

/**
 * A reply, split from the thread it quotes back at you.
 *
 * Without this a ten-message thread reads as ten copies of itself, each one
 * longer than the last, and the sentence somebody actually wrote is two lines
 * at the top of a screenful you have to scroll past.
 *
 * Nothing is thrown away: what was cut comes back as `quoted` and the view
 * offers it. And a message that is *only* a quote — a reply typed underneath
 * with nothing above it — is left whole, because cutting it would leave an
 * empty message, which is worse than a long one.
 *
 * A forwarded message is deliberately not a trailer. Somebody forwarding you
 * something is sending you that thing; it is the message, not a quote of one.
 */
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

/** Cut a long message, at a line break when there is one to cut at. */
export function clip(
  text: string,
  limit: number,
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  const breakAt = text.lastIndexOf('\n', limit)
  const at = breakAt > limit / 2 ? breakAt : limit
  return { text: text.slice(0, at).trimEnd(), truncated: true }
}

/** One message with its text, out of what `format=full` returned. */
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

/**
 * A whole thread, oldest message first.
 *
 * The subject is the one it started with. Every reply after that says "Re:"
 * and means the same thing, so the newest is the worst of them to put at the
 * top of the screen.
 */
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

/**
 * One thread, with the text of every message in it.
 *
 * `format=full` rather than the `metadata` the list uses: this is the single
 * call in Bureau that brings bodies out of Google. What comes back is held for
 * as long as you are looking at it and written nowhere — not into the vault,
 * which is yours and would then have somebody else's mail in it, and not into
 * a cache, which would be a copy of a mailbox that has since moved on.
 */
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
