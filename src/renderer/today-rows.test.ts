import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../shared/types'
import { eventRows, formatTime, todayLabel, todaySummary } from './today-rows'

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
