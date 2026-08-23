import { describe, expect, it } from 'vitest'
import type { Command, KeyPress, OverlayItem } from './commands'
import {
  conflictingCommand,
  formatHotkey,
  fuzzyMatch,
  hotkeyFromEvent,
  hotkeyLabels,
  hotkeyMatches,
  isUsableHotkey,
  labelWithKey,
  overlayItemsFor,
  rank,
  readHotkey,
  revealed,
  withHotkeys,
  writeHotkey,
} from './commands'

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

  it('matches a key that is punctuation, which the sidebar now uses', () => {
    expect(hotkeyMatches(press('\\', { ctrlKey: true }), { key: '\\', ctrl: true })).toBe(true)
  })
})

describe('formatHotkey', () => {
  it('names modifiers in a fixed order', () => {
    expect(formatHotkey({ key: 'p', ctrl: true, shift: true, alt: true })).toBe('Ctrl Shift Alt P')
  })

  it('uppercases a single letter', () => {
    expect(formatHotkey({ key: 'o', ctrl: true })).toBe('Ctrl O')
  })

  it('draws an arrow as an arrow, not as its DOM name', () => {
    // "Alt arrowleft" is not a key anyone has. The config file still says
    // `alt+arrowleft`, which is the name you can type.
    expect(formatHotkey({ key: 'arrowleft', alt: true })).toBe('Alt ←')
    expect(formatHotkey({ key: 'arrowright', alt: true })).toBe('Alt →')
  })

  it('gives the other named keys the spelling you would read', () => {
    expect(formatHotkey({ key: 'escape' })).toBe('Esc')
    expect(formatHotkey({ key: 'enter', ctrl: true })).toBe('Ctrl Enter')
  })

  it('leaves a key it has no name for alone', () => {
    expect(formatHotkey({ key: 'f7' })).toBe('f7')
  })

  it('names a punctuation key as itself', () => {
    expect(formatHotkey({ key: '\\', ctrl: true })).toBe('Ctrl \\')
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

describe('what the overlay shows', () => {
  const commands: readonly Command[] = [
    { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: () => undefined },
    { id: 'vault.change', label: 'Change vault folder…', run: () => undefined },
  ]
  const notes = [{ path: '/v/One.md', relativePath: 'One.md', title: 'One' }]
  const results = [
    {
      path: '/v/One.md',
      relativePath: 'One.md',
      title: 'One',
      hits: [{ line: 3, text: 'the kettle', from: 4, to: 10 }],
    },
  ]
  const sources = { commands, notes, results }

  it('lists commands, with their keys as the hint', () => {
    const rows = overlayItemsFor('palette', sources)
    expect(rows.map((row) => row.label)).toEqual(['New note', 'Change vault folder…'])
    expect(rows[0]?.hint).toBe('Ctrl N')
    expect(rows[1]?.hint).toBeUndefined()
  })

  it('lists notes, with where they live as the hint', () => {
    const rows = overlayItemsFor('switcher', sources)
    expect(rows).toEqual([{ id: '/v/One.md', label: 'One', hint: 'One.md' }])
  })

  it('lists search results, with the matching line as the hint', () => {
    // The case that shipped broken: the overlay opened, took typing, and
    // listed nothing, because this branch did not exist.
    const rows = overlayItemsFor('search', sources)
    expect(rows).toEqual([{ id: '/v/One.md', label: 'One', hint: 'the kettle' }])
  })

  it('gives every kind an id that identifies what was picked', () => {
    for (const kind of ['palette', 'switcher', 'search'] as const) {
      const rows = overlayItemsFor(kind, sources)
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) expect(row.id).not.toBe('')
    }
  })

  it('copes with a result that matched only on its title', () => {
    const titleOnly = [{ path: '/v/Two.md', relativePath: 'Two.md', title: 'Two', hits: [] }]
    expect(overlayItemsFor('search', { ...sources, results: titleOnly })[0]?.hint).toBeUndefined()
  })

  it('returns nothing when there is nothing to list', () => {
    const empty = { commands: [], notes: [], results: [] }
    for (const kind of ['palette', 'switcher', 'search'] as const) {
      expect(overlayItemsFor(kind, empty)).toEqual([])
    }
  })
})

describe('writing and reading a binding', () => {
  it.each([
    [{ key: 'n', ctrl: true }, 'ctrl+n'],
    [{ key: 'f', ctrl: true, shift: true }, 'ctrl+shift+f'],
    [{ key: 'escape' }, 'escape'],
    [{ key: 'N', ctrl: true, alt: true }, 'ctrl+alt+n'],
  ])('writes %o as %s', (hotkey, written) => {
    expect(writeHotkey(hotkey)).toBe(written)
  })

  it('reads back exactly what it wrote', () => {
    for (const hotkey of [
      { key: 'n', ctrl: true, shift: false, alt: false },
      { key: 'f', ctrl: true, shift: true, alt: false },
      { key: 'escape', ctrl: false, shift: false, alt: false },
      { key: '+', ctrl: true, shift: false, alt: false },
    ]) {
      expect(readHotkey(writeHotkey(hotkey))).toEqual(hotkey)
    }
  })

  it('reads the plus key, which is also the separator', () => {
    expect(readHotkey('ctrl++')).toEqual({ key: '+', ctrl: true, shift: false, alt: false })
  })

  it.each([
    ['nothing at all', ''],
    ['a modifier nobody has', 'hyper+n'],
    ['a typo for one that exists', 'crtl+n'],
  ])('refuses %s rather than binding something wrong', (_label, written) => {
    expect(readHotkey(written)).toBeNull()
  })
})

describe('hotkeyFromEvent', () => {
  const press = (key: string, held: Partial<KeyPress> = {}): KeyPress => ({
    key,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...held,
  })

  it('describes the press that was made', () => {
    expect(hotkeyFromEvent(press('K', { ctrlKey: true, shiftKey: true }))).toEqual({
      key: 'k',
      ctrl: true,
      shift: true,
      alt: false,
    })
  })

  it.each(['Control', 'Shift', 'Alt', 'Meta'])(
    'reads %s on its own as the start of a binding rather than one',
    (key) => {
      expect(hotkeyFromEvent(press(key, { ctrlKey: true }))).toBeNull()
    },
  )

  it('refuses anything with the Windows key in it', () => {
    expect(hotkeyFromEvent(press('k', { metaKey: true, ctrlKey: true }))).toBeNull()
  })
})

describe('isUsableHotkey', () => {
  it.each([
    ['a bare letter, which would eat every one you typed', { key: 'n' }],
    ['shift and a letter, which is just a capital', { key: 'n', shift: true }],
  ])('refuses %s', (_label, hotkey) => {
    expect(isUsableHotkey(hotkey)).toBe(false)
  })

  it.each([
    ['ctrl', { key: 'n', ctrl: true }],
    ['alt', { key: 'n', alt: true }],
    ['escape, which types nothing anyway', { key: 'escape' }],
    ['a function key', { key: 'f5' }],
  ])('allows %s', (_label, hotkey) => {
    expect(isUsableHotkey(hotkey)).toBe(true)
  })
})

describe('withHotkeys', () => {
  const commands: readonly Command[] = [
    { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: () => undefined },
    { id: 'vault.change', label: 'Change folder', run: () => undefined },
  ]

  it('leaves a command you have not touched exactly as it was', () => {
    expect(withHotkeys(commands, {})[0]).toBe(commands[0])
  })

  it('puts your key on the command instead of the one it ships with', () => {
    const bound = withHotkeys(commands, { 'note.new': 'ctrl+alt+n' })
    expect(bound[0]?.hotkey).toEqual({ key: 'n', ctrl: true, shift: false, alt: true })
  })

  it('can give a key to a command that shipped without one', () => {
    const bound = withHotkeys(commands, { 'vault.change': 'ctrl+shift+o' })
    expect(bound[1]?.hotkey).toEqual({ key: 'o', ctrl: true, shift: true, alt: false })
  })

  it('leaves a mangled override unbound rather than quietly restoring the default', () => {
    const bound = withHotkeys(commands, { 'note.new': 'crtl+n' })
    expect(bound[0]?.hotkey).toBeUndefined()
  })

  it('ignores an override for a command that does not exist', () => {
    expect(withHotkeys(commands, { 'nothing.here': 'ctrl+j' })).toHaveLength(2)
  })
})

describe('conflictingCommand', () => {
  const commands: readonly Command[] = [
    { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: () => undefined },
    {
      id: 'settings.open',
      label: 'Settings',
      hotkey: { key: ',', ctrl: true },
      run: () => undefined,
    },
    { id: 'vault.change', label: 'Change folder', run: () => undefined },
  ]

  it('names the command already using a key', () => {
    expect(conflictingCommand(commands, { key: 'n', ctrl: true }, 'settings.open')?.label).toBe(
      'New note',
    )
  })

  it('does not call a command a conflict with itself', () => {
    expect(conflictingCommand(commands, { key: 'n', ctrl: true }, 'note.new')).toBeNull()
  })

  it('finds no conflict with a key nothing uses', () => {
    expect(conflictingCommand(commands, { key: 'j', ctrl: true, alt: true }, 'note.new')).toBeNull()
  })

  it('tells a modified press apart from the bare one', () => {
    expect(conflictingCommand(commands, { key: 'n', ctrl: true, shift: true }, 'x')).toBeNull()
  })
})

describe('naming a key on a button', () => {
  const commands: readonly Command[] = [
    { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: () => undefined },
    { id: 'vault.change', label: 'Change folder', run: () => undefined },
  ]

  it('reads the key off the command rather than off a string somebody typed', () => {
    expect(hotkeyLabels(commands)).toEqual({ 'note.new': 'Ctrl N' })
  })

  it('follows a key that has been changed, which is the whole reason it exists', () => {
    expect(hotkeyLabels(withHotkeys(commands, { 'note.new': 'ctrl+alt+j' }))).toEqual({
      'note.new': 'Ctrl Alt J',
    })
  })

  it('puts the key after the label when there is one', () => {
    expect(labelWithKey('New note', 'Ctrl N')).toBe('New note (Ctrl N)')
  })

  it.each([
    ['a command with no key', undefined],
    ['a key that came back empty', ''],
  ])('says nothing about %s rather than an empty bracket', (_label, key) => {
    expect(labelWithKey('New note', key)).toBe('New note')
  })
})

describe('a command that is not in the list', () => {
  const kismet: OverlayItem = { id: 'colophon.open', label: 'Kismet', hidden: true }
  const ordinary: OverlayItem = { id: 'note.new', label: 'New note' }

  it('shows an ordinary command whatever has been typed', () => {
    expect(revealed(ordinary, '')).toBe(true)
    expect(revealed(ordinary, 'new')).toBe(true)
  })

  it('hides the hidden one when nothing has been typed', () => {
    expect(revealed(kismet, '')).toBe(false)
  })

  it('shows it when its name is typed in full, in any case, with stray spaces', () => {
    for (const query of ['Kismet', 'kismet', 'KISMET', '  kismet  ']) {
      expect(revealed(kismet, query)).toBe(true)
    }
  })

  it.each(['k', 'kis', 'kismets', 'ki smet', 'ksmt'])(
    'stays hidden for %o, which a fuzzy match would have let through',
    (query) => {
      expect(revealed(kismet, query)).toBe(false)
    },
  )

  it('carries the flag from the command onto the row the palette draws', () => {
    const commands: readonly Command[] = [
      { id: 'note.new', label: 'New note', run: () => undefined },
      { id: 'colophon.open', label: 'Kismet', hidden: true, run: () => undefined },
    ]
    const items = overlayItemsFor('palette', { commands, notes: [], results: [] })
    expect(items.map((item) => item.hidden)).toEqual([undefined, true])
  })
})
