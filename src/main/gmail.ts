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
 * them if there were.
 *
 * The decision this milestone turns on — whether a thread is waiting on you —
 * is a set of small pure functions with tests, not a condition buried inside a
 * fetch. It is also the part most likely to be wrong in a way you only notice
 * as a vague sense that the list is not to be trusted.
 */

import type { MailThread } from '../shared/types'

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

async function get(url: string, accessToken: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (response.status === 403) {
    throw new Error('Google refused to hand over the mail. Reconnect to grant access.')
  }
  if (!response.ok) {
    throw new Error(`Google would not hand over the mail (${String(response.status)}).`)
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
