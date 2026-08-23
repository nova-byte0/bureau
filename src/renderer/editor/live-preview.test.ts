import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  altTextOf,
  blockDecorationsFor,
  decorationsFor,
  drawnImages,
  noteField,
  editedAnchor,
  editedAtField,
  editedLabel,
  frontMatterRange,
  urlAt,
} from './live-preview'

/**
 * These run without a browser. An EditorState parses markdown perfectly well on
 * its own, so the rule that actually matters — the line you are on shows its
 * raw syntax, every other line shows the result — can be checked as data.
 */
function stateFor(doc: string, cursor = 0): EditorState {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage })],
  })
  // Force a full parse; otherwise the tree may still be empty for a fresh state.
  ensureSyntaxTree(state, doc.length, 5000)
  return state
}

/** The document ranges that are replaced (hidden or swapped for a widget). */
function replaced(doc: string, cursor = 0): { from: number; to: number; text: string }[] {
  const state = stateFor(doc, cursor)
  return decorationsFor(state, 0, doc.length)
    .filter((range) => range.from !== range.to)
    .filter(
      (range) => range.value.spec.widget !== undefined || range.value.spec.class === undefined,
    )
    .map((range) => ({
      from: range.from,
      to: range.to,
      text: doc.slice(range.from, range.to),
    }))
}

/** The text of what the block decorations replace, in document order. */
function blocksIn(doc: string, cursor = 0): string[] {
  return blockDecorationsFor(stateFor(doc, cursor))
    .filter((range) => range.from !== range.to)
    .map((range) => doc.slice(range.from, range.to))
}

/** The CSS classes applied as line decorations, in document order. */
function lineClasses(doc: string, cursor = 0): string[] {
  const state = stateFor(doc, cursor)
  return decorationsFor(state, 0, doc.length)
    .filter((range) => range.from === range.to)
    .map((range) => String(range.value.spec.class))
}

describe('hiding syntax off the cursor line', () => {
  it('hides the hashes and the space after them', () => {
    // Cursor parked on line 3, well away from the heading.
    const doc = '# Title\n\nprose'
    expect(replaced(doc, doc.length).map((range) => range.text)).toEqual(['# '])
  })

  it('leaves the hashes visible on the line being edited', () => {
    expect(replaced('# Title\n\nprose', 2)).toEqual([])
  })

  it('hides emphasis markers', () => {
    const doc = 'some **bold** text\n\nelsewhere'
    expect(replaced(doc, doc.length).map((range) => range.text)).toEqual(['**', '**'])
  })

  it('reveals emphasis markers when the cursor is inside them', () => {
    // Cursor within the word "bold" itself.
    expect(replaced('some **bold** text\n\nelsewhere', 9)).toEqual([])
  })

  it('keeps them hidden when the cursor is elsewhere on the same line', () => {
    // The whole point of revealing per element rather than per line: editing
    // one word must not un-render every other bold word beside it.
    const doc = 'some **bold** text\n\nelsewhere'
    expect(replaced(doc, 2).map((range) => range.text)).toEqual(['**', '**'])
  })

  it('reveals only the emphasis being edited, not its neighbours', () => {
    const doc = '**one** and **two**\n\nelsewhere'
    // Cursor inside "two"; the markers around "one" stay hidden.
    expect(replaced(doc, 15).map((range) => range.text)).toEqual(['**', '**'])
  })

  it('hides emphasis inside a list item', () => {
    const doc = '- **bold** works fine\n\nelsewhere'
    expect(replaced(doc, doc.length).map((range) => range.text)).toEqual(['**', '**'])
  })

  it('hides inline code backticks', () => {
    const doc = 'run `npm test` now\n\nelsewhere'
    expect(replaced(doc, doc.length).map((range) => range.text)).toEqual(['`', '`'])
  })

  it('hides the brackets and the url of a link', () => {
    const doc = 'see [the docs](http://example.invalid)\n\nelsewhere'
    expect(replaced(doc, doc.length).map((range) => range.text)).toEqual([
      '[',
      ']',
      '(',
      'http://example.invalid',
      ')',
    ])
  })

  it('hides a blockquote marker', () => {
    const doc = '> quoted\n\nelsewhere'
    expect(replaced(doc, doc.length).map((range) => range.text)).toEqual(['>'])
  })

  it('leaves list bullets alone, because they are the list', () => {
    const doc = '- one\n- two\n\nelsewhere'
    expect(replaced(doc, doc.length)).toEqual([])
  })

  it('reveals everything a wide selection covers', () => {
    const doc = '# One\n\n## Two'
    const state = EditorState.create({
      doc,
      selection: { anchor: 0, head: doc.length },
      extensions: [markdown({ base: markdownLanguage })],
    })
    ensureSyntaxTree(state, doc.length, 5000)
    const hidden = decorationsFor(state, 0, doc.length).filter((range) => range.from !== range.to)
    expect(hidden).toEqual([])
  })
})

describe('checkboxes', () => {
  it('replaces a task marker with a widget', () => {
    const doc = '- [ ] call the bank\n\nelsewhere'
    const swapped = replaced(doc, doc.length)
    expect(swapped.map((range) => range.text)).toEqual(['[ ]'])
  })

  it('marks a done task as done', () => {
    const doc = '- [x] booked\n\nelsewhere'
    const state = stateFor(doc, doc.length)
    const widget = decorationsFor(state, 0, doc.length).find(
      (range) => range.value.spec.widget !== undefined,
    )
    expect(widget?.value.spec.widget).toMatchObject({ done: true })
  })

  it('leaves an open task unticked', () => {
    const doc = '- [ ] not yet\n\nelsewhere'
    const state = stateFor(doc, doc.length)
    const widget = decorationsFor(state, 0, doc.length).find(
      (range) => range.value.spec.widget !== undefined,
    )
    expect(widget?.value.spec.widget).toMatchObject({ done: false })
  })

  it('shows the raw brackets while the cursor is on the task', () => {
    expect(replaced('- [ ] call the bank', 8)).toEqual([])
  })
})

describe('block decorations', () => {
  it('marks every line of a fenced block', () => {
    const doc = ['```ts', 'const a = 1', 'const b = 2', '```', '', 'after'].join('\n')
    const fences = lineClasses(doc, doc.length).filter((name) => name === 'cm-md-fence')
    expect(fences).toHaveLength(4)
  })

  it('marks every line of a blockquote', () => {
    const doc = ['> one', '> two', '', 'after'].join('\n')
    const quotes = lineClasses(doc, doc.length).filter((name) => name === 'cm-md-quote')
    expect(quotes).toHaveLength(2)
  })

  it('never produces an empty replacement, which CodeMirror rejects', () => {
    const doc = ['# a', '## b', '- [ ] c', '> d', '`e`', '**f**', '[g](h)', '```', 'i', '```'].join(
      '\n',
    )
    const state = stateFor(doc, doc.length)
    for (const range of decorationsFor(state, 0, doc.length)) {
      const isLineDecoration = range.value.spec.class !== undefined && range.from === range.to
      if (!isLineDecoration) expect(range.to).toBeGreaterThan(range.from)
    }
  })

  it('produces nothing at all for an empty document', () => {
    expect(decorationsFor(stateFor(''), 0, 0)).toEqual([])
  })
})

describe('urlAt', () => {
  it('finds the url behind link text', () => {
    const doc = 'see [the docs](http://example.invalid/page) now'
    // Position inside "the docs".
    expect(urlAt(stateFor(doc), 8)).toBe('http://example.invalid/page')
  })

  it('finds the url when the click lands on the url itself', () => {
    const doc = 'see [the docs](http://example.invalid/page) now'
    expect(urlAt(stateFor(doc), 20)).toBe('http://example.invalid/page')
  })

  it('finds a bare url', () => {
    const doc = 'go to http://example.invalid/thing today'
    expect(urlAt(stateFor(doc), 12)).toBe('http://example.invalid/thing')
  })

  it('strips the angle brackets of an autolink', () => {
    const doc = 'go to <http://example.invalid/thing> today'
    expect(urlAt(stateFor(doc), 12)).toBe('http://example.invalid/thing')
  })

  it('returns null for ordinary prose', () => {
    expect(urlAt(stateFor('nothing linkable here'), 5)).toBeNull()
  })

  it('returns null inside a link that has no url', () => {
    expect(urlAt(stateFor('[just brackets]'), 5)).toBeNull()
  })
})

describe('the checkbox widget', () => {
  it('carries the position it must edit when ticked', () => {
    const doc = '- [ ] call the bank\n\nelsewhere'
    const state = stateFor(doc, doc.length)
    const widget = decorationsFor(state, 0, doc.length).find(
      (range) => range.value.spec.widget !== undefined,
    )
    // Exactly the "[ ]", not the bullet before it.
    expect(widget?.value.spec.widget).toMatchObject({ done: false, from: 2, to: 5 })
    expect(doc.slice(2, 5)).toBe('[ ]')
  })

  it('points at the right task when there are several', () => {
    const doc = ['- [ ] first', '- [x] second', '', 'elsewhere'].join('\n')
    const state = stateFor(doc, doc.length)
    const widgets = decorationsFor(state, 0, doc.length)
      .filter((range) => range.value.spec.widget !== undefined)
      .map((range) => range.value.spec.widget as { done: boolean; from: number; to: number })

    expect(widgets).toHaveLength(2)
    for (const widget of widgets) {
      expect(doc.slice(widget.from, widget.to)).toBe(widget.done ? '[x]' : '[ ]')
    }
  })
})

describe('frontmatter', () => {
  const note = [
    '---',
    "event: 'google:abc'",
    "date: '2026-08-21'",
    '---',
    '',
    '# A meeting',
    '',
  ].join('\n')

  it('finds the block at the top of a note', () => {
    const range = frontMatterRange(stateFor(note))
    expect(range).not.toBeNull()
    expect(note.slice(range?.from, range?.to)).toBe(
      ['---', "event: 'google:abc'", "date: '2026-08-21'", '---'].join('\n'),
    )
  })

  it('draws it small and quiet rather than as the heading markdown thinks it is', () => {
    const classes = lineClasses(note)
    expect(classes.slice(0, 4)).toEqual([
      'cm-md-front-line',
      'cm-md-front-line',
      'cm-md-front-line',
      'cm-md-front-line',
    ])
  })

  it('stops at the closing marker and leaves the note alone', () => {
    expect(lineClasses(note).length).toBe(4)
  })

  it('is not fooled by a rule in the middle of a note', () => {
    expect(frontMatterRange(stateFor(['# A note', '', '---', '', 'text'].join('\n')))).toBeNull()
  })

  it('needs a closing marker, so an opening rule alone is just a rule', () => {
    expect(frontMatterRange(stateFor(['---', '', 'just a note'].join('\n')))).toBeNull()
  })

  it('ignores a closing marker far too far down to be frontmatter', () => {
    const long = ['---', ...Array.from({ length: 60 }, () => 'a line'), '---'].join('\n')
    expect(frontMatterRange(stateFor(long))).toBeNull()
  })

  it('has nothing to find in an empty note', () => {
    expect(frontMatterRange(stateFor(''))).toBeNull()
  })

  it('has nothing to find in a note that is only a rule', () => {
    expect(frontMatterRange(stateFor('---'))).toBeNull()
  })

  it('handles an empty block, which is still a block', () => {
    const range = frontMatterRange(stateFor(['---', '---', '', 'text'].join('\n')))
    expect(range).toEqual({ from: 0, to: 7 })
  })
})

describe('frontmatter, once you are not in it', () => {
  const note = ['---', "event: 'google:abc'", '---', '', '# A meeting', '', 'text'].join('\n')

  it('is hidden while you are writing somewhere else', () => {
    const away = note.indexOf('text')
    // Hiding it replaces whole lines, which makes it a block decoration, so it
    // sits with the others that change the height of the document.
    expect(blocksIn(note, away)).toContain(['---', "event: 'google:abc'", '---'].join('\n'))
  })

  it('comes back the moment the cursor is in it', () => {
    expect(blocksIn(note, 5)).not.toContain(['---', "event: 'google:abc'", '---'].join('\n'))
    expect(lineClasses(note, 5)).toContain('cm-md-front-line')
  })

  it('is reachable at the very top of the document, so the cursor cannot be trapped', () => {
    expect(lineClasses(note, 0)).toContain('cm-md-front-line')
  })

  it('leaves the rest of the note decorated as usual', () => {
    const away = note.indexOf('text')
    // The heading's `# ` is still hidden, which is the ordinary rule at work.
    expect(replaced(note, away).map((range) => range.text)).toContain('# ')
  })
})

describe('editedLabel', () => {
  const now = new Date(2026, 7, 21, 16, 30)

  it('names today rather than dating it', () => {
    expect(editedLabel(new Date(2026, 7, 21, 9, 5).getTime(), now)).toMatch(/^Edited today at /)
  })

  it('names yesterday', () => {
    expect(editedLabel(new Date(2026, 7, 20, 22, 0).getTime(), now)).toMatch(
      /^Edited yesterday at /,
    )
  })

  it('dates anything older in the same year, without the year', () => {
    const label = editedLabel(new Date(2026, 6, 4, 11, 0).getTime(), now)
    expect(label).toContain('4')
    expect(label).not.toContain('2026')
  })

  it('gives the year once it is a different one', () => {
    expect(editedLabel(new Date(2025, 2, 3, 11, 0).getTime(), now)).toContain('2025')
  })

  it('crosses the new year without calling January yesterday', () => {
    const newYear = new Date(2026, 0, 1, 9, 0)
    expect(editedLabel(new Date(2025, 11, 31, 23, 0).getTime(), newYear)).toMatch(
      /^Edited yesterday at /,
    )
  })

  it('says nothing at all for a time it cannot read', () => {
    expect(editedLabel(Number.NaN, now)).toBe('')
  })
})

describe('editedAnchor', () => {
  const anchorFor = (doc: string): { at: number; side: number } | null => {
    const state = stateFor(doc)
    return editedAnchor(state, frontMatterRange(state))
  }

  it('sits under the note title', () => {
    const doc = ['# A meeting', '', 'text'].join('\n')
    expect(anchorFor(doc)).toEqual({ at: '# A meeting'.length, side: 1 })
  })

  it('sits under the title even with frontmatter above it', () => {
    const doc = ['---', "event: 'x'", '---', '', '# A meeting', ''].join('\n')
    const at = doc.indexOf('# A meeting') + '# A meeting'.length
    expect(anchorFor(doc)).toEqual({ at, side: 1 })
  })

  it('goes above the first line when the note has no title', () => {
    expect(anchorFor(['just some text', 'and more'].join('\n'))).toEqual({ at: 0, side: -1 })
  })

  it('skips the blank lines a template leaves behind', () => {
    const doc = ['', '', '# A meeting'].join('\n')
    expect(anchorFor(doc)?.side).toBe(1)
  })

  it('is not drawn at all in an empty note', () => {
    expect(anchorFor('')).toBeNull()
  })

  it('is not drawn in a note that is only frontmatter', () => {
    expect(anchorFor(['---', "event: 'x'", '---'].join('\n'))).toBeNull()
  })

  it('does not mistake a hash without a space for a heading', () => {
    expect(anchorFor('#notaheading')).toEqual({ at: 0, side: -1 })
  })
})

/** A state that knows when the file was saved, as the real editor always does. */
function stateWithEdited(doc: string, cursor: number, editedAt: number | null): EditorState {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage }), editedAtField.init(() => editedAt)],
  })
  ensureSyntaxTree(state, doc.length, 5000)
  return state
}

describe('what may come from the view plugin', () => {
  /**
   * The rule CodeMirror enforces by throwing.
   *
   * A view plugin is handed only the range that is on screen, so a decoration
   * that changes the height of the document would move the very lines that
   * range was measured from. Two kinds do that: a block widget or replacement,
   * and a replacement that swallows a line break.
   *
   * The throw lands in the middle of a DOM update, and the next thing that
   * would have run is the code that works out where the caret goes — so the
   * caret stops moving while the words keep appearing. That is how this was
   * found, and it is why this test exists rather than a comment.
   */
  function offenders(doc: string, cursor: number): string[] {
    // With an edited time, because the real editor always has one by the time
    // you are typing: the widget that draws it is the block decoration that
    // every note gets, frontmatter or not.
    const state = stateWithEdited(doc, cursor, 1_700_000_000_000)
    const broken: string[] = []
    for (const range of decorationsFor(state, 0, doc.length)) {
      const spec: { block?: boolean; class?: string; widget?: unknown } = range.value.spec
      if (spec.block === true) broken.push(`block decoration at ${String(range.from)}`)
      if (range.from !== range.to && spec.class === undefined) {
        if (range.to > state.doc.lineAt(range.from).to) {
          broken.push(`replacement across a line break at ${String(range.from)}`)
        }
      }
    }
    return broken
  }

  const note = [
    '---',
    "event: 'google:abc'",
    'date: 2026-08-21',
    '---',
    '',
    '# A meeting',
    '',
    'Some **bold** and *italic* and `code` and a [[Wikilink]].',
    '',
    '- [ ] a task',
    '- [x] a finished one',
    '',
    '> a quotation',
    '> that runs on',
    '',
    '```js',
    'const x = 1',
    '```',
    '',
    'A link: https://example.com/page',
  ].join('\n')

  it('gives out nothing that changes the height of the document', () => {
    // Every cursor position, because which decorations exist depends on where
    // the cursor is, and the crash only needed one of them to be wrong.
    for (let cursor = 0; cursor <= note.length; cursor += 1) {
      expect(offenders(note, cursor)).toEqual([])
    }
  })

  it('gives out nothing that changes the height of an empty note either', () => {
    expect(offenders('', 0)).toEqual([])
  })
})

describe('the decorations that change the height of the document', () => {
  /** The widgets, as the labels they draw. */
  function widgets(doc: string, cursor: number, editedAt: number | null): number[] {
    return blockDecorationsFor(stateWithEdited(doc, cursor, editedAt))
      .filter((range) => range.from === range.to)
      .map((range) => range.from)
  }

  const note = ['# A note', '', 'and its first line'].join('\n')

  it('draws the edited line under the note title', () => {
    expect(widgets(note, note.length, 1_700_000_000_000)).toEqual([note.indexOf('\n')])
  })

  it('draws nothing at all until the edited time is known', () => {
    expect(widgets(note, note.length, null)).toEqual([])
  })

  it('draws it above the first line of a note with no title', () => {
    const untitled = 'just writing'
    expect(widgets(untitled, 0, 1_700_000_000_000)).toEqual([0])
  })

  it('leaves a note that is only frontmatter without one', () => {
    const only = ['---', 'event: x', '---'].join('\n')
    expect(widgets(only, only.length, 1_700_000_000_000)).toEqual([])
  })

  it('is a block decoration, which is the whole reason it lives here', () => {
    const found = blockDecorationsFor(stateWithEdited(note, note.length, 1_700_000_000_000))
    expect(found.length).toBeGreaterThan(0)
    for (const range of found) {
      const spec: { block?: boolean } = range.value.spec
      expect(spec.block).toBe(true)
    }
  })
})

describe('an address written on its own', () => {
  /**
   * Found by looking at a note rather than at a test: the reply heading of a
   * draft ends in an email address, and on screen it ended in nothing.
   *
   * Both a bare address and the target of `[text](url)` arrive as a `URL`
   * node. Hiding the second leaves the words behind; hiding the first leaves
   * an empty space where something you typed used to be. This had been true of
   * every bare link in every note since live preview shipped.
   */
  const away = (doc: string): string[] =>
    replaced(`${doc}\nelsewhere`, doc.length + 5).map((r) => r.text)

  it('keeps a bare web address visible', () => {
    expect(away('See https://example.com now')).not.toContain('https://example.com')
  })

  it('keeps a bare email address visible', () => {
    expect(away('Ask jane@example.com about it')).not.toContain('jane@example.com')
  })

  it('keeps the address in a draft reply heading, which is where this was found', () => {
    expect(away('## Reply to jane@example.com')).not.toContain('jane@example.com')
  })

  it('still hides the target of a link that has words of its own', () => {
    expect(away('A [proper link](https://example.com) here')).toContain('https://example.com')
  })

  it('still shows the words of that link', () => {
    const doc = 'A [proper link](https://example.com) here'
    expect(away(doc)).not.toContain('proper link')
  })
})

/**
 * A picture in a note. The state needs to know which note, because the link is
 * written relative to it — that is what `noteField` carries.
 */
function stateWithNote(doc: string, note: string, cursor = 0): EditorState {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage }), noteField.init(() => note)],
  })
  ensureSyntaxTree(state, doc.length, 5000)
  return state
}

describe('the pictures a note draws', () => {
  const note = 'daily/2026-08-23.md'
  const line = '![A diagram](../attachments/2026/a.png)'

  it('draws one that has a line to itself', () => {
    const found = drawnImages(stateWithNote(`Before\n\n${line}\n\nAfter`, note, 0))
    expect(found).toHaveLength(1)
    expect(found[0]?.url).toBe('bureau-file://vault/attachments/2026/a.png')
    expect(found[0]?.alt).toBe('A diagram')
  })

  it('replaces exactly the line, so the block decoration is legal', () => {
    const doc = `Before\n${line}\nAfter`
    const found = drawnImages(stateWithNote(doc, note, 0))
    expect(found[0]?.from).toBe(doc.indexOf(line))
    expect(found[0]?.to).toBe(doc.indexOf(line) + line.length)
  })

  it('leaves the line you are on as raw markdown, like everything else here', () => {
    const doc = `Before\n${line}\nAfter`
    expect(drawnImages(stateWithNote(doc, note, doc.indexOf(line) + 3))).toStrictEqual([])
  })

  it('will not draw one in the middle of a sentence', () => {
    // Deliberate: a block decoration has to cover whole lines, and an inline
    // widget whose height the editor has not accounted for is the same class
    // of bug as the one that cost this project a day.
    expect(drawnImages(stateWithNote(`see ${line} there`, note))).toStrictEqual([])
  })

  it('never fetches a remote image, which is the tracking pixel rule holding', () => {
    expect(drawnImages(stateWithNote('![](https://example.com/pixel.gif)', note))).toStrictEqual([])
    expect(drawnImages(stateWithNote('![](data:image/png;base64,AAAA)', note))).toStrictEqual([])
  })

  it('draws nothing at all when it does not know which note it is in', () => {
    // Every other test of this file builds a state without the field, and a
    // picture drawn against the wrong note would point at the wrong file.
    expect(drawnImages(stateFor(`${line}`))).toStrictEqual([])
  })

  it('reaches the block decorations, which is where a height change must come from', () => {
    const doc = `${line}\n\nsomething else`
    const found = blockDecorationsFor(stateWithNote(doc, note, doc.length))
    expect(found).toHaveLength(1)
    expect(found[0]?.value.spec.block).toBe(true)
  })
})

describe('altTextOf', () => {
  it('is the words between the brackets', () => {
    expect(altTextOf('![A diagram](a.png)')).toBe('A diagram')
  })

  it('is empty for a picture with nothing said about it', () => {
    expect(altTextOf('![](a.png)')).toBe('')
    expect(altTextOf('not an image')).toBe('')
  })
})
