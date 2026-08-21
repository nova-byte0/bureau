import { describe, expect, it } from 'vitest'
import type { KeyPress } from './commands'
import { formatHotkey, fuzzyMatch, hotkeyMatches, rank } from './commands'

function press(key: string, modifiers: Partial<KeyPress> = {}): KeyPress {
  return { key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...modifiers }
}

describe('hotkeyMatches', () => {
  it('matches a plain modifier combination', () => {
    expect(hotkeyMatches(press('p', { ctrlKey: true }), { key: 'p', ctrl: true })).toBe(true)
  })

  it('is case-insensitive about the key', () => {
    expect(hotkeyMatches(press('P', { ctrlKey: true }), { key: 'p', ctrl: true })).toBe(true)
  })

  it('refuses when a required modifier is missing', () => {
    expect(hotkeyMatches(press('p'), { key: 'p', ctrl: true })).toBe(false)
  })

  it('refuses when an extra modifier is held', () => {
    expect(
      hotkeyMatches(press('p', { ctrlKey: true, shiftKey: true }), { key: 'p', ctrl: true }),
    ).toBe(false)
  })

  it('refuses when the Windows key is held', () => {
    expect(
      hotkeyMatches(press('p', { ctrlKey: true, metaKey: true }), { key: 'p', ctrl: true }),
    ).toBe(false)
  })

  it('matches a shifted binding only with shift', () => {
    const binding = { key: 'p', ctrl: true, shift: true }
    expect(hotkeyMatches(press('p', { ctrlKey: true, shiftKey: true }), binding)).toBe(true)
    expect(hotkeyMatches(press('p', { ctrlKey: true }), binding)).toBe(false)
  })

  it('matches an unmodified key', () => {
    expect(hotkeyMatches(press('escape'), { key: 'escape' })).toBe(true)
  })
})

describe('formatHotkey', () => {
  it('names modifiers in a fixed order', () => {
    expect(formatHotkey({ key: 'p', ctrl: true, shift: true, alt: true })).toBe('Ctrl Shift Alt P')
  })

  it('uppercases a single letter', () => {
    expect(formatHotkey({ key: 'o', ctrl: true })).toBe('Ctrl O')
  })

  it('leaves a named key alone', () => {
    expect(formatHotkey({ key: 'escape' })).toBe('escape')
  })
})

describe('fuzzyMatch', () => {
  it('matches a subsequence', () => {
    expect(fuzzyMatch('nn', 'New note')).not.toBeNull()
  })

  it('refuses text that does not contain the letters in order', () => {
    expect(fuzzyMatch('zz', 'New note')).toBeNull()
    expect(fuzzyMatch('en', 'New note')).not.toBeNull()
    expect(fuzzyMatch('wn', 'New note')).not.toBeNull()
    expect(fuzzyMatch('nw', 'note New')).not.toBeNull()
  })

  it('is case-insensitive', () => {
    expect(fuzzyMatch('NEW', 'new note')).not.toBeNull()
  })

  it('reports where it matched, for highlighting', () => {
    expect(fuzzyMatch('nn', 'New note')?.positions).toEqual([0, 4])
  })

  it('treats an empty query as matching everything, with no highlight', () => {
    expect(fuzzyMatch('', 'anything')).toEqual({ score: 0, positions: [] })
    expect(fuzzyMatch('   ', 'anything')).toEqual({ score: 0, positions: [] })
  })

  it('ignores spaces in the query', () => {
    expect(fuzzyMatch('n n', 'New note')?.positions).toEqual([0, 4])
  })

  it('scores a word-start match above a mid-word one', () => {
    const wordStart = fuzzyMatch('n', 'New note')?.score ?? 0
    const midWord = fuzzyMatch('n', 'Unnamed')?.score ?? 0
    expect(wordStart).toBeGreaterThan(midWord)
  })

  it('scores consecutive letters above scattered ones', () => {
    const consecutive = fuzzyMatch('note', 'note')?.score ?? 0
    const scattered = fuzzyMatch('note', 'no tremendous excitement')?.score ?? 0
    expect(consecutive).toBeGreaterThan(scattered)
  })

  it('prefers the shorter of two equally good labels', () => {
    const short = fuzzyMatch('new', 'New note')?.score ?? 0
    const long = fuzzyMatch('new', 'New note from a template somewhere')?.score ?? 0
    expect(short).toBeGreaterThan(long)
  })
})

describe('rank', () => {
  const labels = ['New note', 'Open note', 'Change vault folder', 'Toggle notes sidebar']
  const identity = (value: string): string => value

  it('puts the obvious answer first', () => {
    expect(rank(labels, 'nn', identity)[0]?.item).toBe('New note')
  })

  it('drops items that do not match at all', () => {
    expect(rank(labels, 'zzz', identity)).toEqual([])
  })

  it('keeps the original order when the query is empty', () => {
    expect(rank(labels, '', identity).map((entry) => entry.item)).toEqual(labels)
  })

  it('keeps the original order between equally good matches', () => {
    const tied = ['note one', 'note two']
    expect(rank(tied, 'note', identity).map((entry) => entry.item)).toEqual(tied)
  })

  it('carries the highlight positions through', () => {
    expect(rank(['New note'], 'nn', identity)[0]?.positions).toEqual([0, 4])
  })

  it('reads the label through the accessor it is given', () => {
    const notes = [{ title: 'Reading list' }, { title: 'Weekly review' }]
    const ranked = rank(notes, 'weekly', (note) => note.title)
    expect(ranked[0]?.item.title).toBe('Weekly review')
  })
})
