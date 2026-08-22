import { describe, expect, it } from 'vitest'
import type { MainView, ScreenView, ViewRequest } from './main-view'
import { nextView } from './main-view'

/** Every value of `MainView`, so a test can be asked about all of them at once. */
const VIEWS: readonly MainView[] = ['editor', 'today', 'mail', 'graph', 'settings', 'colophon']
const SCREENS: readonly ScreenView[] = ['today', 'mail', 'graph', 'settings', 'colophon']
const TOGGLED: readonly ScreenView[] = ['today', 'mail', 'graph', 'settings']

describe('opening a note', () => {
  const note: ViewRequest = { kind: 'note' }

  it.each(VIEWS)('lands on the editor from %s', (from) => {
    expect(nextView(from, note).view).toBe('editor')
  })

  it('is the case the five booleans got wrong', () => {
    // Clicking a note in the sidebar while a screen was open set the note and
    // left the screen in front of it, so nothing appeared to happen.
    expect(nextView('settings', note).view).toBe('editor')
  })

  it('never asks for a fetch, which is why it needs no wiring', () => {
    for (const from of VIEWS) expect(nextView(from, note).fetch).toBeNull()
  })

  it('leaves an open thread alone: it is closed on the way back into Mail', () => {
    expect(nextView('mail', note).closesThread).toBe(false)
  })
})

describe('a screen with a button', () => {
  it.each(TOGGLED)('%s opens from the editor', (screen) => {
    expect(nextView('editor', { kind: 'toggle', view: screen }).view).toBe(screen)
  })

  it.each(TOGGLED)('%s pressed again puts the note back', (screen) => {
    expect(nextView(screen, { kind: 'toggle', view: screen }).view).toBe('editor')
  })

  it.each(TOGGLED)('%s replaces whichever screen was up, rather than stacking', (screen) => {
    for (const from of SCREENS) {
      if (from === screen) continue
      expect(nextView(from, { kind: 'toggle', view: screen }).view).toBe(screen)
    }
  })

  it('closes an open thread both on the way in and on the way out', () => {
    expect(nextView('editor', { kind: 'toggle', view: 'mail' }).closesThread).toBe(true)
    expect(nextView('mail', { kind: 'toggle', view: 'mail' }).closesThread).toBe(true)
  })

  it('asks for nothing on the way back to the note', () => {
    for (const screen of TOGGLED) {
      expect(nextView(screen, { kind: 'toggle', view: screen }).fetch).toBeNull()
    }
  })
})

describe('what each screen costs to open', () => {
  it.each([
    ['today', 'today'],
    ['mail', 'mail'],
    ['settings', 'paths'],
    ['colophon', 'tally'],
  ] as const)('%s fetches %s', (screen, fetched) => {
    expect(nextView('editor', { kind: 'open', view: screen }).fetch).toBe(fetched)
  })

  it('the graph fetches nothing, because its own effect rebuilds it', () => {
    expect(nextView('editor', { kind: 'open', view: 'graph' }).fetch).toBeNull()
  })

  it('every screen has an answer, so adding one cannot silently fetch nothing', () => {
    // The record this reads is typed by ScreenView, so a new screen will not
    // compile without an entry. This is the other half: that the entry is
    // reached, for every screen, by the way in that the app actually uses.
    const reached = SCREENS.map((screen) => nextView('editor', { kind: 'open', view: screen }))
    expect(reached.map((change) => change.view)).toEqual(SCREENS)
  })
})

describe('opening rather than toggling', () => {
  it('the colophon opens again when it is already open', () => {
    // The only way in is to type its name, so typing it again means you want it.
    expect(nextView('colophon', { kind: 'open', view: 'colophon' }).view).toBe('colophon')
  })

  it('closing a screen from inside it goes to the editor', () => {
    expect(nextView('colophon', { kind: 'open', view: 'editor' }).view).toBe('editor')
  })

  it('closing a screen leaves a thread open, the same as opening a note', () => {
    expect(nextView('colophon', { kind: 'open', view: 'editor' }).closesThread).toBe(false)
  })
})

describe('the shape of the answer', () => {
  it('never lands anywhere that is not a MainView', () => {
    const requests: readonly ViewRequest[] = [
      { kind: 'note' },
      ...SCREENS.map((view): ViewRequest => ({ kind: 'open', view })),
      ...TOGGLED.map((view): ViewRequest => ({ kind: 'toggle', view })),
      { kind: 'open', view: 'editor' },
    ]
    for (const from of VIEWS) {
      for (const request of requests) {
        expect(VIEWS).toContain(nextView(from, request).view)
      }
    }
  })

  it('only ever leaves for the editor or arrives at the screen asked for', () => {
    for (const from of VIEWS) {
      for (const view of TOGGLED) {
        const change = nextView(from, { kind: 'toggle', view })
        expect(change.view === view || change.view === 'editor').toBe(true)
      }
    }
  })
})
