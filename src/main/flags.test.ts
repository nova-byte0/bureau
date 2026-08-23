import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CalendarEvent, MailThread } from '../shared/types'
import { gmailThreadKey, googleEventKey } from '../shared/types'
import type { SeenFetch } from './flags'
import {
  CARRIED_DAYS,
  LINKED_TIMES,
  NOTHING_SEEN,
  SEEN_FRESH_MS,
  STALE_DAYS,
  WAITING_DAYS,
  abandonedReply,
  carriedForward,
  daysBetween,
  flags,
  keptMeaningToWrite,
  fresh,
  longestOpen,
  meetingWithoutNote,
  waitingLongest,
} from './flags'
import { buildLinkTargets } from './links'
import { parseNote } from './parse'
import type { IndexedNote } from './vault'

const VAULT = join('C:', 'vault')
const TODAY = '2026-03-25'

/** A note built the way the app builds one: real text through the real parser. */
function note(relativePath: string, text: string): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  return [path, { path, relativePath, text, parsed: parseNote(text, relativePath) }]
}

/** A daily note, which is what every task rule reads. */
function daily(date: string, ...lines: string[]): [string, IndexedNote] {
  return note(`daily/${date}.md`, lines.join('\n'))
}

function indexOf(...entries: [string, IndexedNote][]): Map<string, IndexedNote> {
  return new Map(entries)
}

describe('counting days between two dates', () => {
  it('counts a single day', () => {
    expect(daysBetween('2026-03-24', '2026-03-25')).toBe(1)
  })

  it('counts across a month boundary', () => {
    expect(daysBetween('2026-02-25', '2026-03-25')).toBe(28)
  })

  it('counts across a leap day rather than assuming the month', () => {
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2)
  })

  it('says nothing rather than guessing when a date makes no sense', () => {
    expect(daysBetween('not a date', TODAY)).toBe(0)
  })
})

describe('a task written down again and again', () => {
  it('says nothing when a task appears on two days, which is a coincidence', () => {
    const index = indexOf(
      daily('2026-03-24', '- [ ] Ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('speaks up on the third day, which is a habit', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ring the bank'),
      daily('2026-03-24', '- [ ] Ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)?.text).toBe(
      'You have written “Ring the bank” on 3 separate days. It is still open.',
    )
  })

  it('matches the threshold to the constant rather than to a literal', () => {
    const dates = ['2026-03-21', '2026-03-22', '2026-03-23', '2026-03-24', '2026-03-25']
    const index = indexOf(
      ...dates.slice(0, CARRIED_DAYS).map((date) => daily(date, '- [ ] Ring the bank')),
    )
    expect(carriedForward(index)).not.toBeNull()
  })

  it('does not care about case or spacing, which is how the same task gets retyped', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ring   the Bank'),
      daily('2026-03-24', '- [ ] ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).not.toBeNull()
  })

  it('reads a task through its links, so brackets are not part of the comparison', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ask [[Weekly review|the review]]'),
      daily('2026-03-24', '- [ ] Ask the review'),
      daily('2026-03-25', '- [ ] ask   THE REVIEW'),
    )
    expect(carriedForward(index)?.text).toContain('“Ask the review”')
  })

  it('offers the first day it was written, which is the one worth opening', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] Ring the bank'),
      daily('2026-03-24', '- [ ] Ring the bank'),
      daily('2026-03-25', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)?.path).toBe(join(VAULT, 'daily', '2026-03-23.md'))
  })

  it('ignores a task once it is done, however many times it was written', () => {
    const index = indexOf(
      daily('2026-03-23', '- [x] Ring the bank'),
      daily('2026-03-24', '- [x] Ring the bank'),
      daily('2026-03-25', '- [x] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('ignores the empty task line the daily template writes', () => {
    const index = indexOf(
      daily('2026-03-23', '- [ ] '),
      daily('2026-03-24', '- [ ] '),
      daily('2026-03-25', '- [ ] '),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('does not count one note written three times as three days', () => {
    const index = indexOf(
      daily('2026-03-25', '- [ ] Ring the bank', '- [ ] Ring the bank', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('reads only daily notes, because an ordinary note is not a day', () => {
    const index = indexOf(
      note('Projects.md', '- [ ] Ring the bank'),
      note('Errands.md', '- [ ] Ring the bank'),
      note('Later.md', '- [ ] Ring the bank'),
    )
    expect(carriedForward(index)).toBeNull()
  })

  it('picks the task carried on the most days when two qualify', () => {
    const index = indexOf(
      daily('2026-03-21', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-22', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-23', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-24', '- [ ] Find a chair'),
    )
    expect(carriedForward(index)?.text).toContain('Find a chair')
  })
})

describe('a task nobody has closed', () => {
  it('says nothing about something written recently', () => {
    const index = indexOf(daily('2026-03-24', '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)).toBeNull()
  })

  it('says nothing until it has been open long enough to have been forgotten', () => {
    const index = indexOf(daily('2026-03-13', '- [ ] Find a chair'))
    expect(daysBetween('2026-03-13', TODAY)).toBeLessThan(STALE_DAYS)
    expect(longestOpen(index, TODAY)).toBeNull()
  })

  it('speaks up once it is older than that, with the count it used', () => {
    const index = indexOf(daily('2026-03-01', '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)?.text).toBe('“Find a chair” has been open 24 days.')
  })

  it('reports the oldest one rather than the first it happened across', () => {
    const index = indexOf(
      daily('2026-02-10', '- [ ] Find a chair'),
      daily('2026-03-01', '- [ ] Order the lamp'),
    )
    expect(longestOpen(index, TODAY)?.text).toContain('Find a chair')
  })

  it('ignores today, which cannot have been forgotten yet', () => {
    const index = indexOf(daily(TODAY, '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)).toBeNull()
  })

  it('sends you to the note the task was written in', () => {
    const index = indexOf(daily('2026-03-01', '- [ ] Find a chair'))
    expect(longestOpen(index, TODAY)?.path).toBe(join(VAULT, 'daily', '2026-03-01.md'))
  })
})

describe('a name nobody has written', () => {
  function linkingNotes(count: number, target: string): [string, IndexedNote][] {
    return Array.from({ length: count }, (_unused, at) =>
      note(`note-${String(at)}.md`, `See [[${target}]].`),
    )
  }

  function flagFor(entries: [string, IndexedNote][]) {
    const index = indexOf(...entries)
    return keptMeaningToWrite(index, buildLinkTargets(index))
  }

  it('says nothing when two notes want it, which is a passing thought', () => {
    expect(flagFor(linkingNotes(2, 'Quarterly plan'))).toBeNull()
  })

  it('speaks up at the threshold, with the count it used', () => {
    expect(flagFor(linkingNotes(LINKED_TIMES, 'Quarterly plan'))?.text).toBe(
      '3 notes point at “Quarterly plan”. Nobody has written it.',
    )
  })

  it('counts notes rather than links, so one keen note is not a crowd', () => {
    expect(
      flagFor([note('Desk.md', '[[Quarterly plan]] [[Quarterly plan]] [[Quarterly plan]]')]),
    ).toBeNull()
  })

  it('says nothing once somebody writes the note', () => {
    const entries = linkingNotes(LINKED_TIMES, 'Quarterly plan')
    entries.push(note('Quarterly plan.md', 'Here at last.'))
    expect(flagFor(entries)).toBeNull()
  })

  it('treats two spellings of the same name as the same name', () => {
    expect(
      flagFor([
        note('a.md', '[[Quarterly plan]]'),
        note('b.md', '[[quarterly plan]]'),
        note('c.md', '[[QUARTERLY PLAN]]'),
      ]),
    ).not.toBeNull()
  })

  it('has nowhere to send you, because the note does not exist', () => {
    expect(flagFor(linkingNotes(LINKED_TIMES, 'Quarterly plan'))?.path).toBeNull()
  })
})

describe('what the panel is handed', () => {
  function allFlags(entries: [string, IndexedNote][]) {
    const index = indexOf(...entries)
    return flags(index, buildLinkTargets(index), TODAY)
  }

  it('says nothing at all about an empty vault', () => {
    expect(allFlags([])).toEqual([])
  })

  it('says nothing about a vault where everything is in order', () => {
    expect(allFlags([daily(TODAY, '- [ ] Find a chair'), note('Desk.md', 'All done.')])).toEqual([])
  })

  it('keeps the same order however many rules have something to say', () => {
    const entries: [string, IndexedNote][] = [
      daily('2026-02-01', '- [ ] Ring the bank'),
      daily('2026-03-23', '- [ ] Ring the bank'),
      daily('2026-03-24', '- [ ] Ring the bank'),
      note('a.md', '[[Quarterly plan]]'),
      note('b.md', '[[Quarterly plan]]'),
      note('c.md', '[[Quarterly plan]]'),
    ]
    expect(allFlags(entries).map((flag) => flag.id)).toEqual(['carried', 'stale', 'unwritten'])
  })

  it('never says more than one thing per rule', () => {
    const found = allFlags([
      daily('2026-02-01', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-23', '- [ ] Ring the bank', '- [ ] Find a chair'),
      daily('2026-03-24', '- [ ] Ring the bank', '- [ ] Find a chair'),
    ])
    expect(new Set(found.map((flag) => flag.id)).size).toBe(found.length)
    expect(found.length).toBeLessThanOrEqual(3)
  })
})

/* ---- what the vault cannot answer on its own ----------------------------- */

const NOW = new Date('2026-03-25T09:00:00Z')

/** A thread as Gmail hands it over, already filtered to "waiting on you". */
function thread(id: string, at: string, over: Partial<MailThread> = {}): MailThread {
  return {
    id,
    subject: 'The invoice',
    from: 'Jane Ashworth',
    fromAddress: 'jane@example.invalid',
    snippet: 'Any thoughts on this?',
    at,
    unread: false,
    messageCount: 2,
    ...over,
  }
}

function event(id: string, start: string, over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id,
    title: 'Design review',
    start,
    end: start,
    allDay: false,
    location: null,
    url: null,
    ...over,
  }
}

/** A note Bureau wrote about a thread, with or without a draft in it. */
function threadNote(name: string, key: string, date: string, ...body: string[]) {
  return note(
    `${name}.md`,
    ['---', `message: '${key}'`, `date: '${date}'`, '---', '', `# ${name}`, ...body].join('\n'),
  )
}

describe('the thread you have stopped seeing', () => {
  it('says nothing when Google has not been asked', () => {
    expect(waitingLongest(NOTHING_SEEN, NOW)).toBeNull()
  })

  it('says nothing about a thread that arrived this week', () => {
    const seen = { threads: [thread('a', '2026-03-23T09:00:00Z')], events: [] }
    expect(waitingLongest(seen, NOW)).toBeNull()
  })

  it('speaks once a thread has been waiting long enough', () => {
    const at = new Date(NOW.getTime() - WAITING_DAYS * 86400000).toISOString()
    const flag = waitingLongest({ threads: [thread('a', at)], events: [] }, NOW)
    expect(flag?.text).toContain('The invoice')
    expect(flag?.text).toContain('Jane Ashworth')
    expect(flag?.text).toContain(`${String(WAITING_DAYS)} days`)
  })

  it('picks the oldest, which is the one Mail sorts to the bottom', () => {
    const seen = {
      threads: [
        thread('recent', '2026-03-24T09:00:00Z', { subject: 'Lunch' }),
        thread('ancient', '2026-01-05T09:00:00Z', { subject: 'The contract' }),
      ],
      events: [],
    }
    expect(waitingLongest(seen, NOW)?.text).toContain('The contract')
  })

  it('ignores a date it cannot read rather than counting from zero', () => {
    const seen = { threads: [thread('a', 'not a date')], events: [] }
    expect(waitingLongest(seen, NOW)).toBeNull()
  })

  it('has nowhere to send you, because a thread is not a file', () => {
    const at = new Date(NOW.getTime() - 30 * 86400000).toISOString()
    const flag = waitingLongest({ threads: [thread('a', at)], events: [] }, NOW)
    expect(flag?.path).toBeNull()
    expect(flag?.line).toBeNull()
  })
})

describe('a meeting today with no note', () => {
  const later = '2026-03-25T14:30:00Z'

  it('says nothing when the calendar has not been fetched', () => {
    expect(meetingWithoutNote(NOTHING_SEEN, {}, NOW)).toBeNull()
  })

  it('names the meeting and the time it starts', () => {
    const flag = meetingWithoutNote({ threads: [], events: [event('e1', later)] }, {}, NOW)
    expect(flag?.text).toContain('Design review')
    expect(flag?.text).toMatch(/\d{2}:\d{2}/)
  })

  it('says nothing about a meeting that already has one', () => {
    const claimed = { [googleEventKey('e1')]: join(VAULT, 'Design review.md') }
    expect(
      meetingWithoutNote({ threads: [], events: [event('e1', later)] }, claimed, NOW),
    ).toBeNull()
  })

  it('says nothing about a meeting that has already started', () => {
    const past = { threads: [], events: [event('e1', '2026-03-25T08:00:00Z')] }
    expect(meetingWithoutNote(past, {}, NOW)).toBeNull()
  })

  it('offers the next one, not the first of the day', () => {
    const seen = {
      threads: [],
      events: [
        event('late', '2026-03-25T16:00:00Z', { title: 'Retro' }),
        event('soon', '2026-03-25T11:00:00Z', { title: 'Standup' }),
      ],
    }
    expect(meetingWithoutNote(seen, {}, NOW)?.text).toContain('Standup')
  })

  it('skips an all-day entry, which is a marker rather than a meeting', () => {
    const seen = { threads: [], events: [event('e1', later, { allDay: true })] }
    expect(meetingWithoutNote(seen, {}, NOW)).toBeNull()
  })
})

describe('a reply you started and never sent', () => {
  const KEY = gmailThreadKey('t1')
  const waiting = { threads: [thread('t1', '2026-03-11T09:00:00Z')], events: [] }
  const withDraft = (date = '2026-03-11') =>
    threadNote('The invoice', KEY, date, '## Reply to jane@example.invalid', '', 'Jane — yes, but')

  it('says nothing when Google has not been asked, rather than guessing', () => {
    // The whole safety of this rule is that Google decides whether the reply is
    // still owed. With no answer from Google there is no question to ask.
    expect(abandonedReply(indexOf(withDraft()), NOTHING_SEEN, TODAY)).toBeNull()
  })

  it('speaks when the thread is still waiting and the note holds a draft', () => {
    const flag = abandonedReply(indexOf(withDraft()), waiting, TODAY)
    expect(flag?.text).toContain('Jane Ashworth')
    expect(flag?.text).toContain('14 days')
  })

  it('says nothing when the note has no draft in it', () => {
    const bare = threadNote('The invoice', KEY, '2026-03-11', 'Notes about the invoice.')
    expect(abandonedReply(indexOf(bare), waiting, TODAY)).toBeNull()
  })

  it('says nothing once Google stops reporting the thread as waiting', () => {
    // You replied from your phone. The draft is still in the note and the note
    // cannot know that; Google can, and Google is the source of truth.
    const answered = { threads: [thread('other', '2026-03-11T09:00:00Z')], events: [] }
    expect(abandonedReply(indexOf(withDraft()), answered, TODAY)).toBeNull()
  })

  it('counts from the date in the note, which is a number you can check', () => {
    const flag = abandonedReply(indexOf(withDraft('2026-03-24')), waiting, TODAY)
    expect(flag?.text).toContain('1 day')
  })

  it('ignores a note whose date is not a date', () => {
    const odd = threadNote(
      'The invoice',
      KEY,
      'last Tuesday',
      '## Reply to jane@example.invalid',
      '',
      'yes',
    )
    expect(abandonedReply(indexOf(odd), waiting, TODAY)).toBeNull()
  })

  it('offers the oldest when several were abandoned', () => {
    const seen = {
      threads: [
        thread('t1', '2026-03-11T09:00:00Z', { from: 'Jane Ashworth' }),
        thread('t2', '2026-03-01T09:00:00Z', { from: 'Peter Nkemdirim' }),
      ],
      events: [],
    }
    const index = indexOf(
      threadNote('Invoice', gmailThreadKey('t1'), '2026-03-11', '## Reply to a@b.invalid', '', 'x'),
      threadNote(
        'Contract',
        gmailThreadKey('t2'),
        '2026-03-01',
        '## Reply to c@d.invalid',
        '',
        'y',
      ),
    )
    expect(abandonedReply(index, seen, TODAY)?.text).toContain('Peter Nkemdirim')
  })

  it('sends you to the note, because this one does have a file', () => {
    expect(abandonedReply(indexOf(withDraft()), waiting, TODAY)?.path).toContain('The invoice')
  })
})

describe('all six rules together', () => {
  const targets = buildLinkTargets(indexOf())

  it('says nothing at all about a vault and a mailbox in good order', () => {
    expect(flags(indexOf(), targets, TODAY, NOTHING_SEEN, NOW)).toEqual([])
  })

  it('answers the vault-only three with no Google data at all', () => {
    const index = indexOf(daily('2026-02-01', '- [ ] ring the bank'))
    const found = flags(index, buildLinkTargets(index), TODAY)
    expect(found.map((flag) => flag.id)).toEqual(['stale'])
  })

  it('keeps the fixed order when every rule has something to say', () => {
    const at = new Date(NOW.getTime() - 30 * 86400000).toISOString()
    const index = indexOf(
      daily('2026-03-25', '- [ ] ring the bank'),
      daily('2026-03-24', '- [ ] ring the bank'),
      daily('2026-02-01', '- [ ] ring the bank'),
      note('Ideas.md', '[[Trip planning]]'),
      note('Trip.md', '[[Trip planning]]'),
      note('Plans.md', '[[Trip planning]]'),
      threadNote('Invoice', gmailThreadKey('t1'), '2026-03-11', '## Reply to a@b.invalid', '', 'x'),
    )
    const seen = {
      threads: [thread('t1', at)],
      events: [event('e1', '2026-03-25T14:30:00Z')],
    }
    const found = flags(index, buildLinkTargets(index), TODAY, seen, NOW)
    expect(found.map((flag) => flag.id)).toEqual([
      'carried',
      'stale',
      'unwritten',
      'waiting',
      'unnoted',
      'abandoned',
    ])
  })

  it('drops the Google three and keeps the rest when nothing has been fetched', () => {
    const index = indexOf(
      daily('2026-02-01', '- [ ] ring the bank'),
      threadNote('Invoice', gmailThreadKey('t1'), '2026-03-11', '## Reply to a@b.invalid', '', 'x'),
    )
    const found = flags(index, buildLinkTargets(index), TODAY, NOTHING_SEEN, NOW)
    expect(found.map((flag) => flag.id)).toEqual(['stale'])
  })
})

describe('how long an answer from Google speaks for', () => {
  const AT = 1_700_000_000_000
  const seen: SeenFetch<readonly string[]> = { what: ['something'], at: AT }

  it('is nothing when nothing has been fetched', () => {
    expect(fresh(null, AT, [])).toEqual([])
  })

  it('is what was fetched, the moment it was fetched', () => {
    expect(fresh(seen, AT, [])).toEqual(['something'])
  })

  it('still answers just inside the window', () => {
    expect(fresh(seen, AT + SEEN_FRESH_MS - 1, [])).toEqual(['something'])
  })

  it('goes quiet the moment the window closes', () => {
    // Not "returns something older": there is no such thing here. Past the
    // window it is the same answer as never having asked.
    expect(fresh(seen, AT + SEEN_FRESH_MS, [])).toEqual([])
  })

  it('is twelve hours, which is a working day and not a week', () => {
    expect(SEEN_FRESH_MS).toBe(12 * 60 * 60 * 1000)
  })
})
