import { describe, expect, it } from 'vitest'
import type { MailThread } from '../shared/types'
import {
  addressesIn,
  displayName,
  headerValue,
  inboxQuery,
  needsReply,
  parseMessage,
  parseThreadMessages,
  sortThreads,
  threadFor,
  threadIdsFrom,
} from './gmail'

/** Invented, like every fixture in this repo. */
const ME = 'you@example.com'

function header(name: string, value: string): { name: string; value: string } {
  return { name, value }
}

/** A Gmail message as the metadata format returns one. */
function message(options: {
  readonly id?: string
  readonly from?: string
  readonly to?: string
  readonly cc?: string
  readonly subject?: string
  readonly at?: number
  readonly labels?: readonly string[]
  readonly unsubscribe?: boolean
  readonly snippet?: string
}): unknown {
  const headers = [
    header('From', options.from ?? 'Someone Else <them@example.com>'),
    header('To', options.to ?? ME),
    header('Subject', options.subject ?? 'A subject'),
  ]
  if (options.cc !== undefined) headers.push(header('Cc', options.cc))
  if (options.unsubscribe === true) {
    headers.push(header('List-Unsubscribe', '<https://example.com/stop>'))
  }
  return {
    id: options.id ?? 'm1',
    snippet: options.snippet ?? 'the first line of it',
    internalDate: String(options.at ?? 1_700_000_000_000),
    labelIds: options.labels ?? ['INBOX'],
    payload: { headers },
  }
}

describe('inboxQuery', () => {
  it('asks Gmail to do the bulk sorting it is already doing', () => {
    expect(inboxQuery()).toContain('in:inbox')
    expect(inboxQuery()).toContain('category:primary')
  })

  it('asks for nothing that could change anything', () => {
    expect(inboxQuery()).not.toMatch(/label:|is:starred/)
  })
})

describe('headerValue', () => {
  const headers = [header('From', 'a@example.com'), header('Subject', 'Hello')]

  it('finds a header', () => {
    expect(headerValue(headers, 'Subject')).toBe('Hello')
  })

  it('does not care about case, because senders do not', () => {
    expect(headerValue(headers, 'subject')).toBe('Hello')
  })

  it.each([
    ['a header that is not there', 'Cc'],
    ['headers that are not a list', 'From'],
  ])('gives null for %s', (label, name) => {
    expect(headerValue(label.includes('not a list') ? 'nonsense' : headers, name)).toBeNull()
  })
})

describe('addressesIn', () => {
  it('reads a bare address', () => {
    expect(addressesIn('them@example.com')).toEqual(['them@example.com'])
  })

  it('reads an address out of a display name', () => {
    expect(addressesIn('Someone Else <them@example.com>')).toEqual(['them@example.com'])
  })

  it('reads several', () => {
    expect(addressesIn('a@example.com, B <b@example.com>')).toEqual([
      'a@example.com',
      'b@example.com',
    ])
  })

  it('does not split inside a quoted name that contains a comma', () => {
    expect(addressesIn('"Doe, Jane" <jane@example.com>, bob@example.com')).toEqual([
      'jane@example.com',
      'bob@example.com',
    ])
  })

  it('lowercases, because addresses are compared and people are inconsistent', () => {
    expect(addressesIn('Them@Example.COM')).toEqual(['them@example.com'])
  })

  it('gives nothing for nothing', () => {
    expect(addressesIn(null)).toEqual([])
    expect(addressesIn('not an address')).toEqual([])
  })
})

describe('displayName', () => {
  it('prefers the name', () => {
    expect(displayName('Someone Else <them@example.com>')).toBe('Someone Else')
  })

  it('falls back to the address when there is no name', () => {
    expect(displayName('them@example.com')).toBe('them@example.com')
  })

  it('drops the quotes people put round their own names', () => {
    expect(displayName('"Doe, Jane" <jane@example.com>')).toBe('Doe, Jane')
  })

  it('says something for a sender with nothing at all', () => {
    expect(displayName(null)).toBe('Unknown sender')
  })
})

describe('parseMessage', () => {
  it('reduces a message to what the rule needs', () => {
    const parsed = parseMessage(message({ id: 'abc', at: 1_000 }))
    expect(parsed).toMatchObject({
      id: 'abc',
      to: [ME],
      subject: 'A subject',
      at: 1_000,
      bulk: false,
      unread: false,
    })
  })

  it('notices a message you have not read', () => {
    expect(parseMessage(message({ labels: ['INBOX', 'UNREAD'] }))?.unread).toBe(true)
  })

  it('treats a List-Unsubscribe header as the machine admitting it is bulk', () => {
    expect(parseMessage(message({ unsubscribe: true }))?.bulk).toBe(true)
  })

  it.each(['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'])(
    'treats %s as bulk',
    (label) => {
      expect(parseMessage(message({ labels: ['INBOX', label] }))?.bulk).toBe(true)
    },
  )

  it('refuses a message with no id, since nothing could key it', () => {
    expect(parseMessage({ snippet: 'orphan' })).toBeNull()
  })

  it('survives a message with no date rather than inventing one', () => {
    expect(parseMessage({ id: 'a', internalDate: 'soon' })?.at).toBe(0)
  })
})

describe('needsReply', () => {
  const from = (address: string, at = 1_000): unknown =>
    message({ from: address, at, id: `m${String(at)}` })

  const thread = (...messages: readonly unknown[]): ReturnType<typeof parseThreadMessages> =>
    parseThreadMessages({ messages })

  it('says yes when they wrote last and wrote to you', () => {
    expect(needsReply(thread(from('them@example.com')), ME)).toBe(true)
  })

  it('says no when the last word was yours', () => {
    const conversation = thread(from('them@example.com', 1_000), from(ME, 2_000))
    expect(needsReply(conversation, ME)).toBe(false)
  })

  it('says yes when you spoke first and they answered', () => {
    const conversation = thread(from(ME, 1_000), from('them@example.com', 2_000))
    expect(needsReply(conversation, ME)).toBe(true)
  })

  it('orders by when messages arrived, not the order Gmail returned them', () => {
    const conversation = thread(from(ME, 2_000), from('them@example.com', 1_000))
    expect(needsReply(conversation, ME)).toBe(false)
  })

  it('says no when you were only copied in', () => {
    const copied = message({ to: 'someone@example.com', cc: ME })
    expect(needsReply(thread(copied), ME)).toBe(false)
  })

  it('says yes when you are one of several people it was sent to', () => {
    const both = message({ to: `someone@example.com, ${ME}` })
    expect(needsReply(thread(both), ME)).toBe(true)
  })

  it('says no to anything carrying an unsubscribe link', () => {
    expect(needsReply(thread(message({ unsubscribe: true })), ME)).toBe(false)
  })

  it('says no to an empty thread rather than throwing', () => {
    expect(needsReply([], ME)).toBe(false)
  })

  it('does not care whether you have read it', () => {
    const read = thread(message({ labels: ['INBOX'] }))
    const unread = thread(message({ labels: ['INBOX', 'UNREAD'] }))
    expect(needsReply(read, ME)).toBe(needsReply(unread, ME))
  })

  it('does not care what case anyone typed your address in', () => {
    expect(needsReply(thread(message({ to: 'YOU@Example.com' })), ME)).toBe(true)
  })
})

describe('threadFor', () => {
  it('turns a waiting thread into a row', () => {
    const row = threadFor(
      { id: 't1', messages: [message({ from: 'Jane <jane@example.com>', at: 1_700_000_000_000 })] },
      ME,
    )
    expect(row).toMatchObject({
      id: 't1',
      subject: 'A subject',
      from: 'Jane',
      fromAddress: 'jane@example.com',
      messageCount: 1,
    })
    expect(row?.at).toBe(new Date(1_700_000_000_000).toISOString())
  })

  it('gives back nothing for a thread that is not waiting on you', () => {
    expect(threadFor({ id: 't1', messages: [message({ from: ME })] }, ME)).toBeNull()
  })

  it('names a message that has no subject rather than leaving the row blank', () => {
    const noSubject = {
      id: 'm1',
      snippet: 'no subject line at all',
      internalDate: '1700000000000',
      labelIds: ['INBOX'],
      payload: {
        headers: [
          { name: 'From', value: 'them@example.com' },
          { name: 'To', value: ME },
        ],
      },
    }
    expect(threadFor({ id: 't1', messages: [noSubject] }, ME)?.subject).toBe('(no subject)')
  })

  it('counts the messages in the thread', () => {
    const row = threadFor(
      {
        id: 't1',
        messages: [message({ id: 'a', at: 1 }), message({ id: 'b', at: 2 })],
      },
      ME,
    )
    expect(row?.messageCount).toBe(2)
  })

  it('is unread when any message in it is', () => {
    const row = threadFor(
      {
        id: 't1',
        messages: [
          message({ id: 'a', at: 1, labels: ['INBOX', 'UNREAD'] }),
          message({ id: 'b', at: 2 }),
        ],
      },
      ME,
    )
    expect(row?.unread).toBe(true)
  })
})

describe('threadIdsFrom', () => {
  it('reads the ids out of a list', () => {
    expect(threadIdsFrom({ threads: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b'])
  })

  it.each([
    ['an empty inbox', { resultSizeEstimate: 0 }],
    ['a shape it did not expect', { threads: 'none' }],
    ['null', null],
  ])('reads %s as nothing waiting', (_label, value) => {
    expect(threadIdsFrom(value)).toEqual([])
  })
})

describe('sortThreads', () => {
  const row = (id: string, at: string): MailThread => ({
    id,
    subject: 'A subject',
    from: 'Someone Else',
    fromAddress: 'them@example.com',
    snippet: 'the first line of it',
    at,
    unread: false,
    messageCount: 1,
  })

  const older = row('older', '2026-08-01T09:00:00.000Z')
  const newer = row('newer', '2026-08-21T09:00:00.000Z')

  it('puts the most recent first', () => {
    expect(sortThreads([older, newer]).map((thread) => thread.id)).toEqual(['newer', 'older'])
  })

  it('leaves the list it was given alone', () => {
    const given = [older, newer]
    sortThreads(given)
    expect(given.map((thread) => thread.id)).toEqual(['older', 'newer'])
  })
})
