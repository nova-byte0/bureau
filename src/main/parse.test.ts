import { describe, expect, it } from 'vitest'
import { bodyStartOf, frontmatterEnd, parseNote } from './parse'

/** Fixtures read better as lines than as one escaped string. */
function note(...lines: readonly string[]): string {
  return lines.join('\n')
}

describe('title', () => {
  it('prefers the frontmatter title', () => {
    const text = note('---', 'title: Weekly review', '---', '# Something else')
    expect(parseNote(text, 'filename').title).toBe('Weekly review')
  })

  it('falls back to the first heading', () => {
    expect(parseNote(note('# Weekly review', 'prose'), 'filename').title).toBe('Weekly review')
  })

  it('uses the first heading of any level, not just h1', () => {
    expect(parseNote(note('### Deep', 'prose'), 'filename').title).toBe('Deep')
  })

  it('falls back to the filename when there is neither', () => {
    expect(parseNote(note('just prose'), 'filename').title).toBe('filename')
  })

  it('ignores a blank frontmatter title', () => {
    const text = note('---', 'title: "  "', '---', '# Real')
    expect(parseNote(text, 'filename').title).toBe('Real')
  })

  it('ignores an empty heading', () => {
    expect(parseNote(note('#', '## Real'), 'filename').title).toBe('Real')
  })

  it('does not take a title from inside a code fence', () => {
    const text = note('```', '# Not a title', '```', 'prose')
    expect(parseNote(text, 'filename').title).toBe('filename')
  })
})

describe('frontmatter', () => {
  it('reads a mapping', () => {
    const text = note('---', 'title: A', 'aliases:', '  - B', '---', 'body')
    expect(parseNote(text, 'f').frontmatter).toEqual({ title: 'A', aliases: ['B'] })
  })

  it('is null when there is none', () => {
    expect(parseNote(note('# Note'), 'f').frontmatter).toBeNull()
  })

  it('is null, not an error, when the YAML is broken', () => {
    const text = note('---', 'title: [unclosed', '---', '# Body')
    expect(parseNote(text, 'f').frontmatter).toBeNull()
  })

  it('is null when the block is a list rather than a mapping', () => {
    const text = note('---', '- one', '- two', '---', '# Body')
    expect(parseNote(text, 'f').frontmatter).toBeNull()
  })

  it('still finds the body after broken frontmatter', () => {
    const text = note('---', 'title: [unclosed', '---', '# Body')
    expect(parseNote(text, 'f').title).toBe('Body')
  })

  it('treats an unclosed opening --- as a horizontal rule, not frontmatter', () => {
    const text = note('---', '# Body', 'prose')
    const parsed = parseNote(text, 'f')
    expect(parsed.frontmatter).toBeNull()
    expect(parsed.title).toBe('Body')
  })

  it('does not treat a --- further down the file as frontmatter', () => {
    const text = note('# Body', '---', 'title: no', '---')
    expect(parseNote(text, 'f').frontmatter).toBeNull()
  })
})

describe('headings', () => {
  it('records level, text and 1-based line number', () => {
    const parsed = parseNote(note('# One', '', '## Two', '###### Six'), 'f')
    expect(parsed.headings).toEqual([
      { level: 1, text: 'One', line: 1 },
      { level: 2, text: 'Two', line: 3 },
      { level: 6, text: 'Six', line: 4 },
    ])
  })

  it('counts lines from the top of the file, past frontmatter', () => {
    const parsed = parseNote(note('---', 'a: 1', '---', '# One'), 'f')
    expect(parsed.headings[0]?.line).toBe(4)
  })

  it('strips a closing hash sequence', () => {
    expect(parseNote(note('## Two ##'), 'f').headings[0]?.text).toBe('Two')
  })

  it('requires a space after the hashes', () => {
    expect(parseNote(note('#NotAHeading'), 'f').headings).toEqual([])
  })

  it('refuses seven hashes', () => {
    expect(parseNote(note('####### Nope'), 'f').headings).toEqual([])
  })

  it('allows up to three spaces of indent, and no more', () => {
    expect(parseNote(note('   # Yes'), 'f').headings).toHaveLength(1)
    expect(parseNote(note('    # No'), 'f').headings).toEqual([])
  })
})

describe('tasks', () => {
  it('finds open and done tasks with their line numbers', () => {
    const parsed = parseNote(note('- [ ] Call the bank', '- [x] Book the thing'), 'f')
    expect(parsed.tasks).toEqual([
      { text: 'Call the bank', done: false, line: 1 },
      { text: 'Book the thing', done: true, line: 2 },
    ])
  })

  it('accepts an uppercase X', () => {
    expect(parseNote(note('- [X] Done'), 'f').tasks[0]?.done).toBe(true)
  })

  it('accepts other bullet markers and indentation', () => {
    const parsed = parseNote(note('* [ ] Star', '  + [ ] Indented plus'), 'f')
    expect(parsed.tasks.map((task) => task.text)).toEqual(['Star', 'Indented plus'])
  })

  it('ignores a list item that is not a checkbox', () => {
    expect(parseNote(note('- ordinary item'), 'f').tasks).toEqual([])
  })

  it('ignores a checkbox with something other than a space or x', () => {
    expect(parseNote(note('- [?] Unknown'), 'f').tasks).toEqual([])
  })

  it('keeps an empty task', () => {
    expect(parseNote(note('- [ ] '), 'f').tasks).toEqual([{ text: '', done: false, line: 1 }])
  })
})

describe('links', () => {
  it('finds a plain wikilink', () => {
    expect(parseNote(note('see [[Weekly review]]'), 'f').links).toEqual([
      { target: 'Weekly review', heading: null, alias: null, line: 1 },
    ])
  })

  it('separates an alias', () => {
    expect(parseNote(note('[[Weekly review|last week]]'), 'f').links).toEqual([
      { target: 'Weekly review', heading: null, alias: 'last week', line: 1 },
    ])
  })

  it('separates a heading', () => {
    expect(parseNote(note('[[Weekly review#Monday]]'), 'f').links).toEqual([
      { target: 'Weekly review', heading: 'Monday', alias: null, line: 1 },
    ])
  })

  it('separates a heading and an alias together', () => {
    expect(parseNote(note('[[Weekly review#Monday|what I did]]'), 'f').links).toEqual([
      { target: 'Weekly review', heading: 'Monday', alias: 'what I did', line: 1 },
    ])
  })

  it('keeps a path-style target intact', () => {
    expect(parseNote(note('[[projects/Kickoff]]'), 'f').links[0]?.target).toBe('projects/Kickoff')
  })

  it('finds several on one line', () => {
    const parsed = parseNote(note('[[One]] and [[Two]]'), 'f')
    expect(parsed.links.map((link) => link.target)).toEqual(['One', 'Two'])
  })

  it('keeps a link to a heading in this same note', () => {
    expect(parseNote(note('[[#Later]]'), 'f').links).toEqual([
      { target: '', heading: 'Later', alias: null, line: 1 },
    ])
  })

  it('ignores an empty link', () => {
    expect(parseNote(note('[[]] and [[ ]]'), 'f').links).toEqual([])
  })

  it('ignores a single-bracket link', () => {
    expect(parseNote(note('[not a wikilink](http://example.invalid)'), 'f').links).toEqual([])
  })
})

describe('tags', () => {
  it('finds a tag at the start of a line and after a space', () => {
    expect(parseNote(note('#work and #home'), 'f').tags).toEqual(['work', 'home'])
  })

  it('allows slashes, dashes and underscores', () => {
    expect(parseNote(note('#work/admin #two-part #with_underscore'), 'f').tags).toEqual([
      'work/admin',
      'two-part',
      'with_underscore',
    ])
  })

  it('records each tag once', () => {
    expect(parseNote(note('#work', 'more #work'), 'f').tags).toEqual(['work'])
  })

  it('refuses a bare number', () => {
    expect(parseNote(note('issue #2026 and #1'), 'f').tags).toEqual([])
  })

  it('keeps a tag that merely contains digits', () => {
    expect(parseNote(note('#q4-2026'), 'f').tags).toEqual(['q4-2026'])
  })

  it('does not read a heading as a tag', () => {
    expect(parseNote(note('## Section'), 'f').tags).toEqual([])
  })

  it('does read a tag inside a heading', () => {
    expect(parseNote(note('## Section #work'), 'f').tags).toEqual(['work'])
  })

  it('does not read a hash in the middle of a word as a tag', () => {
    expect(parseNote(note('colour#hash'), 'f').tags).toEqual([])
  })
})

describe('code fences', () => {
  it('ignores links, tasks, tags and headings inside a fence', () => {
    const text = note(
      'before',
      '```sh',
      '# a shell comment',
      '#nottag',
      '- [ ] not a task',
      '[[NotALink]]',
      '```',
      'after #realtag',
    )
    const parsed = parseNote(text, 'f')
    expect(parsed.links).toEqual([])
    expect(parsed.tasks).toEqual([])
    expect(parsed.headings).toEqual([])
    expect(parsed.tags).toEqual(['realtag'])
  })

  it('handles tilde fences', () => {
    const text = note('~~~', '#nottag', '~~~', '#realtag')
    expect(parseNote(text, 'f').tags).toEqual(['realtag'])
  })

  it('does not let a tilde close a backtick fence', () => {
    const text = note('```', '~~~', '#stillinside', '```', '#outside')
    expect(parseNote(text, 'f').tags).toEqual(['outside'])
  })

  it('needs a closing fence at least as long as the opening one', () => {
    const text = note('````', '```', '#stillinside', '````', '#outside')
    expect(parseNote(text, 'f').tags).toEqual(['outside'])
  })

  it('does not treat a fence carrying an info string as a closer', () => {
    const text = note('```', '#inside', '```ts', '#alsoinside', '```', '#outside')
    expect(parseNote(text, 'f').tags).toEqual(['outside'])
  })

  it('treats an unclosed fence as running to the end of the file', () => {
    const text = note('```', '#inside', 'still inside')
    expect(parseNote(text, 'f').tags).toEqual([])
  })
})

describe('robustness', () => {
  it.each([
    ['an empty file', ''],
    ['only whitespace', '   \n\n\t'],
    ['only a fence', '```'],
    ['only frontmatter markers', '---\n---'],
    ['unbalanced brackets', '[[[[ ]] ]]]'],
    ['a lone hash', '#'],
    ['carriage returns', '# Title\r\n\r\n- [ ] task\r\n'],
  ])('does not throw on %s', (_label, text) => {
    expect(() => parseNote(text, 'fallback')).not.toThrow()
  })

  it('handles CRLF line endings the same as LF', () => {
    const parsed = parseNote('# Title\r\n\r\n- [ ] task\r\n', 'f')
    expect(parsed.title).toBe('Title')
    expect(parsed.tasks).toEqual([{ text: 'task', done: false, line: 3 }])
  })

  it('always returns a title', () => {
    expect(parseNote('', 'fallback').title).toBe('fallback')
  })
})

/**
 * Where the frontmatter stops is one question, and rewriting a key in a note
 * used to ask it a second time in `vault.ts`. These are the cases the two
 * copies both had to get right, now asked of the one that is left.
 */
describe('frontmatterEnd', () => {
  it('finds the closing line of a block', () => {
    expect(frontmatterEnd(['---', 'title: A', '---', '', 'Body'])).toBe(2)
  })

  it('accepts the other closing marker YAML allows', () => {
    expect(frontmatterEnd(['---', 'title: A', '...', 'Body'])).toBe(2)
  })

  it('is null when the file does not open with one', () => {
    expect(frontmatterEnd(['# A note', '', '---'])).toBeNull()
  })

  it('is null for an opening rule that never closes', () => {
    expect(frontmatterEnd(['---', 'title: A', 'and then nothing'])).toBeNull()
  })

  it('is null for an empty file', () => {
    expect(frontmatterEnd([])).toBeNull()
  })

  it('agrees with bodyStartOf, which is why it is exported', () => {
    const lines = ['---', 'title: A', '---', 'Body']
    expect(bodyStartOf(lines.join('\n'))).toBe((frontmatterEnd(lines) ?? -1) + 1)
  })

  it('agrees with bodyStartOf when there is no block either', () => {
    const lines = ['# A note', 'Body']
    expect(bodyStartOf(lines.join('\n'))).toBe(0)
    expect(frontmatterEnd(lines)).toBeNull()
  })
})
