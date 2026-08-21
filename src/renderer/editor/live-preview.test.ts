import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { decorationsFor, urlAt } from './live-preview'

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

  it('reveals emphasis markers again when the cursor lands on the line', () => {
    expect(replaced('some **bold** text\n\nelsewhere', 3)).toEqual([])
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

  it('treats every line the selection spans as being edited', () => {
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
