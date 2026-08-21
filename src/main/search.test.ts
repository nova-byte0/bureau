import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { search } from './search'
import type { IndexedNote } from './vault'

const VAULT = join('C:', 'vault')

/** An indexed note, invented, with a title and some text. */
function note(relativePath: string, text: string, title?: string): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  return [
    path,
    {
      path,
      relativePath,
      text,
      parsed: {
        title: title ?? relativePath.replace(/\.md$/, ''),
        frontmatter: null,
        headings: [],
        links: [],
        tasks: [],
        tags: [],
      },
    },
  ]
}

function indexOf(...entries: [string, IndexedNote][]): Map<string, IndexedNote> {
  return new Map(entries)
}

describe('finding notes', () => {
  it('finds a note by a word inside it', () => {
    const index = indexOf(note('One.md', 'the kettle needs descaling'))
    expect(search(index, 'kettle').map((r) => r.title)).toEqual(['One'])
  })

  it('ignores case', () => {
    const index = indexOf(note('One.md', 'the Kettle needs descaling'))
    expect(search(index, 'KETTLE')).toHaveLength(1)
  })

  it('requires every term, so typing more narrows the results', () => {
    const index = indexOf(
      note('One.md', 'the kettle needs descaling'),
      note('Two.md', 'the kettle is fine'),
    )
    expect(search(index, 'kettle')).toHaveLength(2)
    expect(search(index, 'kettle descaling').map((r) => r.title)).toEqual(['One'])
  })

  it('matches terms that are spread across different lines', () => {
    const index = indexOf(note('One.md', 'kettle\n\nsomething else\n\ndescaling'))
    expect(search(index, 'kettle descaling')).toHaveLength(1)
  })

  it('finds a note by its title even when the word is not in the text', () => {
    const index = indexOf(note('Weekly review.md', 'nothing relevant in here at all'))
    expect(search(index, 'weekly').map((r) => r.title)).toEqual(['Weekly review'])
  })

  it('returns nothing for an empty query rather than everything', () => {
    const index = indexOf(note('One.md', 'anything'))
    expect(search(index, '')).toEqual([])
    expect(search(index, '   ')).toEqual([])
  })

  it('returns nothing when there is no match', () => {
    expect(search(indexOf(note('One.md', 'anything')), 'zebra')).toEqual([])
  })

  it('copes with an empty vault', () => {
    expect(search(new Map(), 'anything')).toEqual([])
  })
})

describe('ordering', () => {
  it('puts an exact title match first', () => {
    const index = indexOf(
      note('Mentions.md', 'kettle kettle kettle kettle kettle'),
      note('Kettle.md', 'nothing about it'),
    )
    expect(search(index, 'kettle')[0]?.title).toBe('Kettle')
  })

  it('puts a partial title match above a body-only match', () => {
    const index = indexOf(
      note('Body.md', 'the kettle again'),
      note('Kettle repairs.md', 'unrelated words'),
    )
    expect(search(index, 'kettle')[0]?.title).toBe('Kettle repairs')
  })

  it('is stable between identical scores', () => {
    const index = indexOf(note('b.md', 'kettle'), note('a.md', 'kettle'))
    expect(search(index, 'kettle').map((r) => r.title)).toEqual(['a', 'b'])
  })
})

describe('results in context', () => {
  it('reports the line number, counting from one', () => {
    const index = indexOf(note('One.md', 'first line\nsecond line\nthe kettle'))
    expect(search(index, 'kettle')[0]?.hits[0]?.line).toBe(3)
  })

  it('gives the matching line back', () => {
    const index = indexOf(note('One.md', 'the kettle needs descaling'))
    expect(search(index, 'kettle')[0]?.hits[0]?.text).toBe('the kettle needs descaling')
  })

  it('says where the match is, so it can be highlighted', () => {
    const index = indexOf(note('One.md', 'the kettle needs descaling'))
    const hit = search(index, 'kettle')[0]?.hits[0]
    expect(hit?.text.slice(hit.from, hit.to)).toBe('kettle')
  })

  it('windows a long line around the match and marks where it was cut', () => {
    const filler = 'x'.repeat(200)
    const index = indexOf(note('One.md', `${filler} kettle ${filler}`))
    const hit = search(index, 'kettle')[0]?.hits[0]

    expect(hit?.text.startsWith('…')).toBe(true)
    expect(hit?.text.endsWith('…')).toBe(true)
    expect(hit?.text.length).toBeLessThan(120)
    expect(hit?.text.slice(hit.from, hit.to)).toBe('kettle')
  })

  it('does not mark a short line as cut', () => {
    const index = indexOf(note('One.md', 'the kettle'))
    expect(search(index, 'kettle')[0]?.hits[0]?.text).toBe('the kettle')
  })

  it('centres on the earliest term present on the line', () => {
    const index = indexOf(note('One.md', 'descaling the kettle'))
    const hit = search(index, 'kettle descaling')[0]?.hits[0]
    expect(hit?.text.slice(hit.from, hit.to)).toBe('descaling')
  })

  it('skips blank lines', () => {
    const index = indexOf(note('One.md', 'kettle\n\n\nkettle'))
    expect(search(index, 'kettle')[0]?.hits.map((h) => h.line)).toEqual([1, 4])
  })

  it('shows a handful of lines from one note, not all of them', () => {
    const many = Array.from({ length: 50 }, () => 'kettle').join('\n')
    expect(search(indexOf(note('One.md', many)), 'kettle')[0]?.hits.length).toBeLessThanOrEqual(4)
  })

  it('has no hits when only the title matched', () => {
    const index = indexOf(note('Kettle.md', 'nothing relevant'))
    expect(search(index, 'kettle')[0]?.hits).toEqual([])
  })

  it('handles CRLF line endings', () => {
    const index = indexOf(note('One.md', 'first\r\nthe kettle\r\n'))
    expect(search(index, 'kettle')[0]?.hits[0]?.line).toBe(2)
  })
})

describe('limits', () => {
  it('caps how many notes come back', () => {
    const notes = Array.from({ length: 100 }, (_unused, i) =>
      note(`note-${String(i).padStart(3, '0')}.md`, 'kettle'),
    )
    expect(search(indexOf(...notes), 'kettle').length).toBeLessThanOrEqual(60)
  })
})
