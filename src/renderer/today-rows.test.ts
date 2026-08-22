import { describe, expect, it } from 'vitest'
import type { CalendarEvent, TodayTask } from '../shared/types'
import { plainTaskText } from '../shared/types'
import {
  eventRows,
  formatTime,
  isoDay,
  taskDayLabel,
  taskRows,
  todayLabel,
  todaySummary,
} from './today-rows'

/** Local times, so the tests mean the same thing wherever they run. */
function at(hour: number, minute = 0): Date {
  return new Date(2026, 7, 21, hour, minute)
}

function event(partial: Partial<CalendarEvent> & { readonly id: string }): CalendarEvent {
  return {
    title: 'A meeting',
    start: at(9).toISOString(),
    end: at(10).toISOString(),
    allDay: false,
    location: null,
    url: null,
    ...partial,
  }
}

describe('eventRows', () => {
  it('calls an event that has finished past', () => {
    const rows = eventRows([event({ id: '1' })], at(11))
    expect(rows[0]?.phase).toBe('past')
  })

  it('calls an event that has not started later', () => {
    const rows = eventRows([event({ id: '1' })], at(8))
    expect(rows[0]?.phase).toBe('later')
  })

  it('calls an event you are in the middle of now', () => {
    const rows = eventRows([event({ id: '1' })], at(9, 30))
    expect(rows[0]?.phase).toBe('now')
  })

  it('counts the minute an event starts as now, not later', () => {
    expect(eventRows([event({ id: '1' })], at(9))[0]?.phase).toBe('now')
  })

  it('counts the minute an event ends as past, not now', () => {
    expect(eventRows([event({ id: '1' })], at(10))[0]?.phase).toBe('past')
  })

  it('never marks an all-day entry as happening now', () => {
    const allDay = event({
      id: '1',
      allDay: true,
      start: at(0).toISOString(),
      end: new Date(2026, 7, 22).toISOString(),
    })
    expect(eventRows([allDay], at(13))[0]?.phase).toBe('later')
  })

  it('says All day rather than a time nobody chose', () => {
    const allDay = event({ id: '1', allDay: true, start: at(0).toISOString() })
    expect(eventRows([allDay], at(13))[0]?.time).toBe('All day')
  })

  it('gives a timed event a clock time', () => {
    expect(eventRows([event({ id: '1' })], at(8))[0]?.time).toMatch(/9/)
  })

  it('survives an event whose times are nonsense rather than dropping the day', () => {
    const broken = event({ id: '1', start: 'not a date', end: 'not a date' })
    const rows = eventRows([broken], at(9))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.phase).toBe('later')
  })

  it('keeps what a row needs to be clicked and read', () => {
    const full = event({ id: '1', location: 'Room 2', url: 'https://example.com/e' })
    expect(eventRows([full], at(8))[0]).toMatchObject({
      id: '1',
      title: 'A meeting',
      location: 'Room 2',
      url: 'https://example.com/e',
    })
  })
})

describe('formatTime', () => {
  it('gives nothing for a time that cannot be read', () => {
    expect(formatTime('not a date')).toBe('')
  })

  it('includes the minutes', () => {
    expect(formatTime(at(14, 45).toISOString())).toMatch(/45/)
  })
})

describe('todayLabel', () => {
  it('names the day and the date', () => {
    const label = todayLabel(at(9))
    expect(label).toMatch(/21/)
    expect(label.length).toBeGreaterThan(6)
  })
})

describe('todaySummary', () => {
  it('reads like good news when there is nothing on', () => {
    expect(todaySummary([])).toBe('Nothing on the calendar today.')
  })

  it('names what is happening right now, above everything else', () => {
    const rows = eventRows(
      [event({ id: '1', title: 'Standup' }), event({ id: '2', title: 'Later thing' })],
      at(9, 15),
    )
    expect(todaySummary(rows)).toBe('On now: Standup.')
  })

  it('says the day is done when everything has finished', () => {
    expect(todaySummary(eventRows([event({ id: '1' })], at(18)))).toBe('That is the day done.')
  })

  it('names the only thing left, when there is one', () => {
    const rows = eventRows([event({ id: '1', title: 'Standup' })], at(8))
    expect(todaySummary(rows)).toContain('One left: Standup')
  })

  it('counts what is left and names the next one', () => {
    const rows = eventRows(
      [
        event({ id: '1', title: 'Standup' }),
        event({
          id: '2',
          title: 'Review',
          start: at(14).toISOString(),
          end: at(15).toISOString(),
        }),
      ],
      at(8),
    )
    expect(todaySummary(rows)).toContain('2 left')
    expect(todaySummary(rows)).toContain('Standup')
  })
})

function task(partial: Partial<TodayTask> & { readonly line: number }): TodayTask {
  return {
    text: 'tidy the desk',
    path: 'C:\\vault\\daily\\2026-08-21.md',
    relativePath: 'daily/2026-08-21.md',
    date: '2026-08-21',
    ...partial,
  }
}

describe('plainTaskText', () => {
  it('shows the name inside a link, not the brackets', () => {
    expect(plainTaskText('read more about [[Divine Chocolate]]')).toBe(
      'read more about Divine Chocolate',
    )
  })

  it('shows the words you chose when a link has an alias', () => {
    expect(plainTaskText('ask [[Weekly review|the review]] about it')).toBe(
      'ask the review about it',
    )
  })

  it('drops a heading from a link to one', () => {
    expect(plainTaskText('check [[A note#Halfway down]]')).toBe('check A note')
  })

  it('handles a line with two links in it', () => {
    expect(plainTaskText('[[One]] then [[Two]]')).toBe('One then Two')
  })

  it('leaves a line with no links alone', () => {
    expect(plainTaskText('water the plants')).toBe('water the plants')
  })
})

describe('taskDayLabel', () => {
  it('calls today Today', () => {
    expect(taskDayLabel('2026-08-21', '2026-08-21')).toBe('Today')
  })

  it('calls the day before Yesterday', () => {
    expect(taskDayLabel('2026-08-20', '2026-08-21')).toBe('Yesterday')
  })

  it('names the weekday for anything older', () => {
    // 17 August 2026 was a Monday.
    expect(taskDayLabel('2026-08-17', '2026-08-21')).toBe(
      new Date(2026, 7, 17).toLocaleDateString([], { weekday: 'long' }),
    )
  })

  it('works across the end of a month', () => {
    expect(taskDayLabel('2026-07-31', '2026-08-01')).toBe('Yesterday')
  })

  it('gives back a date it cannot read rather than inventing a day', () => {
    expect(taskDayLabel('not a date', '2026-08-21')).toBe('not a date')
  })
})

describe('taskRows', () => {
  it('marks anything not written today as carried over', () => {
    const rows = taskRows([task({ line: 4 }), task({ line: 2, date: '2026-08-19' })], '2026-08-21')
    expect(rows[0]?.carried).toBe(false)
    expect(rows[1]?.carried).toBe(true)
  })

  it('keeps the note and the line, so a click can go there', () => {
    const rows = taskRows([task({ line: 7 })], '2026-08-21')
    expect(rows[0]).toMatchObject({ path: 'C:\\vault\\daily\\2026-08-21.md', line: 7 })
  })

  it('gives two tasks on the same day different ids', () => {
    const rows = taskRows([task({ line: 4 }), task({ line: 5 })], '2026-08-21')
    expect(rows[0]?.id).not.toBe(rows[1]?.id)
  })

  it('has nothing to show for no tasks', () => {
    expect(taskRows([], '2026-08-21')).toEqual([])
  })
})

describe('isoDay', () => {
  it('writes the local date the way the daily notes are named', () => {
    expect(isoDay(new Date(2026, 7, 3, 23, 45))).toBe('2026-08-03')
  })

  it('is the day you are standing in, not the day in Greenwich', () => {
    const lateAtNight = new Date(2026, 0, 1, 23, 30)
    expect(isoDay(lateAtNight)).toBe('2026-01-01')
  })
})

describe('eventRows and the note that goes with an event', () => {
  it('knows when a note already claims the event', () => {
    const rows = eventRows([event({ id: 'abc' })], at(8), {
      'google:abc': String.raw`C:\vault\Design review 2026-08-21.md`,
    })
    expect(rows[0]?.hasNote).toBe(true)
  })

  it('knows when nothing claims it', () => {
    expect(eventRows([event({ id: 'abc' })], at(8), {})[0]?.hasNote).toBe(false)
  })

  it('is not fooled by a note claiming a different event', () => {
    const rows = eventRows([event({ id: 'abc' })], at(8), {
      'google:xyz': String.raw`C:\vault\Other.md`,
    })
    expect(rows[0]?.hasNote).toBe(false)
  })

  it('does not mistake a bare id for a key', () => {
    expect(
      eventRows([event({ id: 'abc' })], at(8), { abc: String.raw`C:\vault\Other.md` })[0]?.hasNote,
    ).toBe(false)
  })

  it('carries the event, since main kept none of them', () => {
    expect(eventRows([event({ id: 'abc' })], at(8))[0]?.event.id).toBe('abc')
  })
})
