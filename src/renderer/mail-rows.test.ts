import { describe, expect, it } from 'vitest'
import type { MailThread } from '../shared/types'
import { arrivedLabel, mailRows, mailSummary } from './mail-rows'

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
