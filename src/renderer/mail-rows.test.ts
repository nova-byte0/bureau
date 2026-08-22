import { describe, expect, it } from 'vitest'
import type { MailThread, ThreadMessage } from '../shared/types'
import type { ThreadRow } from './mail-rows'
import {
  arrivedLabel,
  fileSize,
  gmailLink,
  mailRows,
  mailSummary,
  messageToAnswer,
  quotedMessage,
  stampLabel,
  threadHasNote,
  threadRows,
  threadSummary,
} from './mail-rows'

/** Local times, so the tests mean the same thing wherever they run. */
function at(day: number, hour = 9, minute = 0): Date {
  return new Date(2026, 7, day, hour, minute)
}

function thread(partial: Partial<MailThread> & { readonly id: string }): MailThread {
  return {
    subject: 'A subject',
    from: 'Someone Else',
    fromAddress: 'them@example.com',
    snippet: 'the first line of it',
    at: at(21, 9, 14).toISOString(),
    unread: false,
    messageCount: 1,
    ...partial,
  }
}

describe('arrivedLabel', () => {
  const now = at(21, 16, 30)

  it('gives a time for something that arrived today', () => {
    expect(arrivedLabel(at(21, 9, 14).toISOString(), now)).toMatch(/14/)
  })

  it('names yesterday', () => {
    expect(arrivedLabel(at(20, 22).toISOString(), now)).toBe('Yesterday')
  })

  it('names the weekday for something earlier this week', () => {
    expect(arrivedLabel(at(18, 9).toISOString(), now)).toBe(
      at(18).toLocaleDateString([], { weekday: 'long' }),
    )
  })

  it('dates anything older, since a weekday stops meaning anything', () => {
    const label = arrivedLabel(at(1, 9).toISOString(), now)
    expect(label).toMatch(/1/)
    expect(label).not.toMatch(/day$/)
  })

  it('crosses the end of a month without calling July yesterday', () => {
    expect(arrivedLabel(new Date(2026, 6, 31, 22).toISOString(), new Date(2026, 7, 1, 9))).toBe(
      'Yesterday',
    )
  })

  it('says nothing for a time it cannot read', () => {
    expect(arrivedLabel('not a date', now)).toBe('')
  })
})

describe('mailRows', () => {
  const now = at(21, 16, 30)

  it('keeps what a row needs to be read at a glance', () => {
    const [row] = mailRows([thread({ id: 't1', subject: 'The roof' })], now)
    expect(row).toMatchObject({
      id: 't1',
      subject: 'The roof',
      from: 'Someone Else',
      snippet: 'the first line of it',
    })
  })

  it('says nothing about the length of a thread of one', () => {
    expect(mailRows([thread({ id: 't1' })], now)[0]?.replies).toBeNull()
  })

  it('counts a thread that has been going on without you', () => {
    expect(mailRows([thread({ id: 't1', messageCount: 4 })], now)[0]?.replies).toBe('4 messages')
  })

  it('carries whether it has been read', () => {
    expect(mailRows([thread({ id: 't1', unread: true })], now)[0]?.unread).toBe(true)
  })

  it('has nothing to show for an empty inbox', () => {
    expect(mailRows([], now)).toEqual([])
  })
})

describe('mailSummary', () => {
  const now = at(21, 16, 30)
  const rowsOf = (count: number) =>
    mailRows(
      Array.from({ length: count }, (_unused, index) => thread({ id: `t${String(index)}` })),
      now,
    )

  it('reads like good news when nothing is waiting', () => {
    expect(mailSummary([])).toBe('Nothing is waiting on you.')
  })

  it('counts one without counting', () => {
    expect(mailSummary(rowsOf(1))).toBe('One thread is waiting on a reply.')
  })

  it('counts the rest', () => {
    expect(mailSummary(rowsOf(3))).toBe('3 threads are waiting on a reply.')
  })
})

/* ---- reading one thread -------------------------------------------------- */

function message(partial: Partial<ThreadMessage> & { readonly id: string }): ThreadMessage {
  return {
    from: 'Someone Else',
    fromAddress: 'them@example.com',
    to: ['you@example.com'],
    at: at(21, 9, 14).toISOString(),
    body: 'Are we still on for Tuesday?',
    quoted: null,
    converted: false,
    attachments: [],
    truncated: false,
    fromMe: false,
    ...partial,
  }
}

describe('fileSize', () => {
  it.each([
    [864, '864 bytes'],
    [40_960, '40 KB'],
    [1_500_000, '1.4 MB'],
    [52_428_800, '50 MB'],
  ])('reads %i as %s', (bytes, expected) => {
    expect(fileSize(bytes)).toBe(expected)
  })

  it.each([
    ['a size Gmail did not give', 0],
    ['a nonsense one', Number.NaN],
  ])('says nothing about %s rather than guessing', (_label, bytes) => {
    expect(fileSize(bytes)).toBe('')
  })
})

describe('stampLabel', () => {
  const now = at(21, 16, 30)

  it('gives just the clock for something said today', () => {
    expect(stampLabel(at(21, 9, 14).toISOString(), now)).toBe(
      arrivedLabel(at(21, 9, 14).toISOString(), now),
    )
  })

  it('gives the day and the clock for anything older, unlike the list', () => {
    const stamp = stampLabel(at(20, 17, 40).toISOString(), now)
    expect(stamp).toContain('Yesterday')
    expect(stamp).toMatch(/40/)
  })

  it('says nothing about a date it cannot read', () => {
    expect(stampLabel('not a date', now)).toBe('')
  })
})

describe('threadRows', () => {
  const now = at(21, 16, 30)

  it('opens the last message and closes the rest', () => {
    const rows = threadRows([message({ id: 'a' }), message({ id: 'b' }), message({ id: 'c' })], now)
    expect(rows.map((row) => row.open)).toEqual([false, false, true])
  })

  it('opens the only message of a thread of one', () => {
    expect(threadRows([message({ id: 'a' })], now)[0]?.open).toBe(true)
  })

  it('names you as You, so a thread reads as a conversation', () => {
    const rows = threadRows([message({ id: 'a', from: 'You Yourself', fromMe: true })], now)
    expect(rows[0]?.from).toBe('You')
  })

  it('takes the first line with anything on it as the preview', () => {
    const rows = threadRows(
      [message({ id: 'a', body: '\n\n  Tuesday works.\nAnd so does Wednesday.' })],
      now,
    )
    expect(rows[0]?.preview).toBe('Tuesday works.')
  })

  it('cuts a long first line rather than letting it push the row apart', () => {
    const rows = threadRows([message({ id: 'a', body: 'x'.repeat(400) })], now)
    expect(rows[0]?.preview.endsWith('…')).toBe(true)
    expect(rows[0]?.preview.length).toBeLessThan(140)
  })

  it('previews nothing for a message with no text', () => {
    expect(threadRows([message({ id: 'a', body: '' })], now)[0]?.preview).toBe('')
  })

  it('sizes the attachments it carries through', () => {
    const rows = threadRows(
      [
        message({
          id: 'a',
          attachments: [
            { name: 'budget.xlsx', mimeType: 'application/vnd.ms-excel', bytes: 40_960 },
          ],
        }),
      ],
      now,
    )
    expect(rows[0]?.attachments).toEqual([{ name: 'budget.xlsx', size: '40 KB' }])
  })

  it('reads an empty thread as no rows rather than failing', () => {
    expect(threadRows([], now)).toEqual([])
  })
})

describe('threadSummary', () => {
  const now = at(21, 16, 30)

  it('counts one message without making a number of it', () => {
    const rows = threadRows([message({ id: 'a', from: 'Jane Doe' })], now)
    expect(threadSummary(rows)).toBe('One message · Jane Doe')
  })

  it('names everyone who has spoken, once each', () => {
    const rows = threadRows(
      [
        message({ id: 'a', from: 'Jane Doe' }),
        message({ id: 'b', from: 'You', fromMe: true }),
        message({ id: 'c', from: 'Jane Doe' }),
      ],
      now,
    )
    expect(threadSummary(rows)).toBe('3 messages · Jane Doe, You')
  })

  it('says so rather than reporting zero of something', () => {
    expect(threadSummary([])).toBe('There is nothing in this thread.')
  })
})

describe('threadHasNote', () => {
  it('recognises a thread a note already claims', () => {
    expect(threadHasNote('t1', { 'gmail:t1': 'C:/vault/A note.md' })).toBe(true)
  })

  it('does not mistake an event claim for a thread one', () => {
    expect(threadHasNote('t1', { 'google:t1': 'C:/vault/A meeting.md' })).toBe(false)
  })

  it('says no when nothing has been written about anything', () => {
    expect(threadHasNote('t1', {})).toBe(false)
  })
})

describe('gmailLink', () => {
  it('names the account, so it opens the right mailbox', () => {
    expect(gmailLink('t1', 'you@example.com')).toBe(
      'https://mail.google.com/mail/?authuser=you%40example.com#all/t1',
    )
  })

  it('leaves the account out when there is not one to name', () => {
    expect(gmailLink('t1', '')).toBe('https://mail.google.com/mail/#all/t1')
  })
})

describe('quotedMessage', () => {
  const row = (partial: Partial<ThreadRow>): ThreadRow => ({
    id: 'a',
    from: 'Jane Doe',
    fromAddress: 'jane@example.com',
    when: 'Yesterday, 17:40',
    body: 'Are we still on?',
    preview: 'Are we still on?',
    quoted: null,
    attachments: [],
    converted: false,
    truncated: false,
    fromMe: false,
    open: true,
    ...partial,
  })

  it('names who wrote it and when, above what they wrote', () => {
    expect(quotedMessage(row({}))).toBe('> Jane Doe · Yesterday, 17:40\n>\n> Are we still on?')
  })

  it('quotes every line, so the note renders it as a quotation', () => {
    const lines = quotedMessage(row({ body: 'One\nTwo\nThree' })).split('\n')
    expect(lines.every((line) => line.startsWith('>'))).toBe(true)
  })

  it('leaves blank lines blank rather than trailing a space', () => {
    expect(quotedMessage(row({ body: 'One\n\nTwo' }))).toContain('>\n> Two')
  })

  it('says You when the message is your own', () => {
    expect(quotedMessage(row({ fromMe: true }))).toContain('> You ·')
  })

  it('names the sender even when the time could not be read', () => {
    expect(quotedMessage(row({ when: '' }))).toContain('> Jane Doe')
  })

  it('cuts a very long message rather than copying a mailbox into your vault', () => {
    const long = Array.from({ length: 200 }, (_unused, i) => `line ${String(i)}`).join('\n')
    const quoted = quotedMessage(row({ body: long }))
    expect(quoted.split('\n').length).toBeLessThan(50)
    expect(quoted.endsWith('> …')).toBe(true)
  })
})

describe('messageToAnswer', () => {
  const row = (id: string, fromMe: boolean): ThreadRow => ({
    id,
    from: fromMe ? 'You' : 'Jane Doe',
    fromAddress: fromMe ? 'you@example.com' : 'jane@example.com',
    when: 'Yesterday, 17:40',
    body: `body ${id}`,
    preview: `body ${id}`,
    quoted: null,
    attachments: [],
    converted: false,
    truncated: false,
    fromMe,
    open: false,
  })

  it('answers the last message somebody else wrote', () => {
    expect(messageToAnswer([row('a', false), row('b', false)])?.id).toBe('b')
  })

  it('skips past your own, since quoting yourself helps nobody', () => {
    expect(messageToAnswer([row('a', false), row('b', true)])?.id).toBe('a')
  })

  it('falls back to the last message in a thread you wrote all of', () => {
    expect(messageToAnswer([row('a', true), row('b', true)])?.id).toBe('b')
  })

  it('has nothing to answer in an empty thread', () => {
    expect(messageToAnswer([])).toBeNull()
  })
})
