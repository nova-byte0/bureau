import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildLinkTargets } from './links'
import { parseNote } from './parse'
import { tally, wordsIn } from './tally'
import type { IndexedNote } from './vault'

const VAULT = join('C:', 'vault')

/**
 * An indexed note built the way the app builds one: real text through the real
 * parser. A hand-written `parsed` block would let the fixture disagree with
 * the note it claims to be, which is exactly the bug a tally can have.
 */
function note(relativePath: string, text: string): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  const title = relativePath.replace(/\.md$/, '')
  return [path, { path, relativePath, text, parsed: parseNote(text, title) }]
}

function tallyOf(...entries: [string, IndexedNote][]) {
  const index = new Map(entries)
  return tally(index, buildLinkTargets(index))
}

describe('counting words', () => {
  it('counts runs of non-whitespace', () => {
    expect(wordsIn('one two three')).toBe(3)
  })

  it('is not fooled by blank lines or ragged spacing', () => {
    expect(wordsIn('one  two\n\n\tthree \n')).toBe(3)
  })

  it('does not count the frontmatter above the note', () => {
    expect(wordsIn('---\nparent: Somewhere else\n---\nJust these four words here')).toBe(5)
  })

  it('counts an opening rule that closes nothing as prose, because it is', () => {
    expect(wordsIn('---\nnot frontmatter at all')).toBe(5)
  })

  it('counts nothing in an empty note', () => {
    expect(wordsIn('')).toBe(0)
  })
})

describe('what the vault adds up to', () => {
  it('counts an empty vault as nothing at all', () => {
    expect(tallyOf()).toEqual({
      notes: 0,
      words: 0,
      links: 0,
      unwritten: 0,
      tags: 0,
      tasksDone: 0,
      tasksOpen: 0,
    })
  })

  it('counts notes, words and tags across the whole vault', () => {
    const counted = tallyOf(
      note('Reading.md', 'A book about #glass and #type.'),
      note('Desk.md', 'Two words'),
    )
    expect(counted.notes).toBe(2)
    expect(counted.words).toBe(8)
    expect(counted.tags).toBe(2)
  })

  it('counts a tag used in two notes once, because a vault has one of it', () => {
    expect(tallyOf(note('a.md', '#type'), note('b.md', '#type')).tags).toBe(1)
  })

  it('separates links that arrive somewhere from names nobody has written', () => {
    const counted = tallyOf(
      note('Desk.md', 'See [[Reading]] and [[Quarterly plan]].'),
      note('Reading.md', 'Here.'),
    )
    expect(counted.links).toBe(1)
    expect(counted.unwritten).toBe(1)
  })

  it('counts the same unwritten name from two notes once', () => {
    const counted = tallyOf(
      note('a.md', 'See [[Quarterly plan]].'),
      note('b.md', 'Also [[quarterly plan]].'),
    )
    expect(counted.unwritten).toBe(1)
  })

  it('counts every arriving link, including two notes pointing at the same one', () => {
    const counted = tallyOf(
      note('a.md', '[[Reading]]'),
      note('b.md', '[[Reading]]'),
      note('Reading.md', 'Here.'),
    )
    expect(counted.links).toBe(2)
  })

  it('separates the tasks crossed off from the ones still waiting', () => {
    const counted = tallyOf(
      note('Today.md', '- [x] Post the letter\n- [ ] Ring the bank\n- [ ] Sleep'),
    )
    expect(counted.tasksDone).toBe(1)
    expect(counted.tasksOpen).toBe(2)
  })
})
