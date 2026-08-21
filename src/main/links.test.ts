import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ParsedNote } from '../shared/types'
import {
  backlinksTo,
  buildGraph,
  buildLinkTargets,
  resolveTarget,
  unresolvedTargets,
} from './links'
import type { IndexedNote } from './vault'

const VAULT = join('C:', 'vault')

/** An indexed note, invented, with only the facts these tests care about. */
function note(relativePath: string, facts: Partial<ParsedNote> = {}): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  const indexed: IndexedNote = {
    path,
    relativePath,
    text: '',
    parsed: {
      title: relativePath,
      frontmatter: null,
      headings: [],
      links: [],
      tasks: [],
      tags: [],
      ...facts,
    },
  }
  return [path, indexed]
}

function linkTo(target: string): ParsedNote['links'][number] {
  return { target, heading: null, alias: null, line: 1 }
}

function indexOf(...entries: [string, IndexedNote][]): Map<string, IndexedNote> {
  return new Map(entries)
}

describe('resolving a link', () => {
  it('finds a note by its filename', () => {
    const index = indexOf(note('Weekly review.md'))
    const targets = buildLinkTargets(index)
    expect(resolveTarget(targets, 'Weekly review')).toBe(join(VAULT, 'Weekly review.md'))
  })

  it('ignores case, because nobody types a title exactly', () => {
    const index = indexOf(note('Weekly review.md'))
    const targets = buildLinkTargets(index)
    expect(resolveTarget(targets, 'weekly REVIEW')).toBe(join(VAULT, 'Weekly review.md'))
  })

  it('ignores surrounding whitespace', () => {
    const targets = buildLinkTargets(indexOf(note('Weekly review.md')))
    expect(resolveTarget(targets, '  Weekly review  ')).not.toBeNull()
  })

  it('finds a note by its relative path', () => {
    const targets = buildLinkTargets(indexOf(note('projects/Kickoff.md')))
    expect(resolveTarget(targets, 'projects/Kickoff')).toBe(join(VAULT, 'projects', 'Kickoff.md'))
  })

  it('finds a note in a folder by filename alone', () => {
    const targets = buildLinkTargets(indexOf(note('projects/Kickoff.md')))
    expect(resolveTarget(targets, 'Kickoff')).toBe(join(VAULT, 'projects', 'Kickoff.md'))
  })

  it('tolerates the extension being written out', () => {
    const targets = buildLinkTargets(indexOf(note('Weekly review.md')))
    expect(resolveTarget(targets, 'Weekly review.md')).not.toBeNull()
  })

  it('finds a note by an alias in its frontmatter', () => {
    const index = indexOf(
      note('Weekly review.md', { frontmatter: { aliases: ['WR', 'the weekly'] } }),
    )
    const targets = buildLinkTargets(index)
    expect(resolveTarget(targets, 'WR')).toBe(join(VAULT, 'Weekly review.md'))
    expect(resolveTarget(targets, 'the weekly')).toBe(join(VAULT, 'Weekly review.md'))
  })

  it('accepts a single alias written as a string', () => {
    const index = indexOf(note('Weekly review.md', { frontmatter: { alias: 'WR' } }))
    expect(resolveTarget(buildLinkTargets(index), 'WR')).toBe(join(VAULT, 'Weekly review.md'))
  })

  it('ignores an aliases value that is not text', () => {
    const index = indexOf(note('Weekly review.md', { frontmatter: { aliases: [42, null] } }))
    expect(() => buildLinkTargets(index)).not.toThrow()
    expect(resolveTarget(buildLinkTargets(index), '42')).toBeNull()
  })

  it('prefers a real note over another note that merely aliases the name', () => {
    const index = indexOf(
      note('Kickoff.md'),
      note('Other.md', { frontmatter: { aliases: ['Kickoff'] } }),
    )
    expect(resolveTarget(buildLinkTargets(index), 'Kickoff')).toBe(join(VAULT, 'Kickoff.md'))
  })

  it('prefers a full relative path over a bare filename elsewhere', () => {
    const index = indexOf(note('Kickoff.md'), note('projects/Kickoff.md'))
    const targets = buildLinkTargets(index)
    expect(resolveTarget(targets, 'projects/Kickoff')).toBe(join(VAULT, 'projects', 'Kickoff.md'))
  })

  it('answers the same way every time when two notes share a filename', () => {
    const index = indexOf(note('b/Same.md'), note('a/Same.md'))
    const first = resolveTarget(buildLinkTargets(index), 'Same')
    expect(first).toBe(join(VAULT, 'a', 'Same.md'))
    expect(resolveTarget(buildLinkTargets(index), 'Same')).toBe(first)
  })

  it('returns null for a note that has not been written yet', () => {
    expect(resolveTarget(buildLinkTargets(indexOf(note('One.md'))), 'Quarterly plan')).toBeNull()
  })

  it('returns null for an empty target', () => {
    expect(resolveTarget(buildLinkTargets(indexOf(note('One.md'))), '   ')).toBeNull()
  })

  it('copes with an empty vault', () => {
    expect(resolveTarget(buildLinkTargets(new Map()), 'Anything')).toBeNull()
  })
})

describe('backlinks', () => {
  it('finds the notes that link here', () => {
    const index = indexOf(
      note('Target.md'),
      note('One.md', { links: [linkTo('Target')] }),
      note('Two.md', { links: [linkTo('Target')] }),
      note('Three.md', { links: [linkTo('Somewhere else')] }),
    )
    const found = backlinksTo(index, buildLinkTargets(index), join(VAULT, 'Target.md'))
    // Three.md links somewhere else entirely, so it is not a backlink.
    expect(found).toEqual([join(VAULT, 'One.md'), join(VAULT, 'Two.md')])
  })

  it('does not count a note linking to itself', () => {
    const index = indexOf(note('Target.md', { links: [linkTo('Target')] }))
    expect(backlinksTo(index, buildLinkTargets(index), join(VAULT, 'Target.md'))).toEqual([])
  })

  it('counts a link written through an alias', () => {
    const index = indexOf(
      note('Target.md', { frontmatter: { aliases: ['T'] } }),
      note('One.md', { links: [linkTo('T')] }),
    )
    expect(backlinksTo(index, buildLinkTargets(index), join(VAULT, 'Target.md'))).toEqual([
      join(VAULT, 'One.md'),
    ])
  })

  it('lists a note once however many times it links here', () => {
    const index = indexOf(
      note('Target.md'),
      note('One.md', { links: [linkTo('Target'), linkTo('Target')] }),
    )
    expect(backlinksTo(index, buildLinkTargets(index), join(VAULT, 'Target.md'))).toEqual([
      join(VAULT, 'One.md'),
    ])
  })

  it('is empty for a note nothing points at', () => {
    const index = indexOf(note('Lonely.md'), note('One.md'))
    expect(backlinksTo(index, buildLinkTargets(index), join(VAULT, 'Lonely.md'))).toEqual([])
  })
})

describe('unresolved targets', () => {
  it('lists names that were linked but never written', () => {
    const index = indexOf(
      note('One.md', { links: [linkTo('Quarterly plan'), linkTo('One')] }),
      note('Two.md', { links: [linkTo('Something else')] }),
    )
    expect(unresolvedTargets(index, buildLinkTargets(index))).toEqual([
      'Quarterly plan',
      'Something else',
    ])
  })

  it('lists each missing name once, however many notes want it', () => {
    const index = indexOf(
      note('One.md', { links: [linkTo('Quarterly plan')] }),
      note('Two.md', { links: [linkTo('quarterly PLAN')] }),
    )
    expect(unresolvedTargets(index, buildLinkTargets(index))).toHaveLength(1)
  })

  it('ignores a link that points within the same note', () => {
    const index = indexOf(
      note('One.md', { links: [{ target: '', heading: 'Later', alias: null, line: 1 }] }),
    )
    expect(unresolvedTargets(index, buildLinkTargets(index))).toEqual([])
  })

  it('is empty when everything resolves', () => {
    const index = indexOf(note('One.md', { links: [linkTo('Two')] }), note('Two.md'))
    expect(unresolvedTargets(index, buildLinkTargets(index))).toEqual([])
  })
})

describe('the graph', () => {
  it('makes a node of every note', () => {
    const index = indexOf(note('One.md'), note('Two.md'))
    expect(buildGraph(index, buildLinkTargets(index)).nodes.map((n) => n.label)).toEqual([
      'One.md',
      'Two.md',
    ])
  })

  it('makes an edge of a resolved link', () => {
    const index = indexOf(note('One.md', { links: [linkTo('Two')] }), note('Two.md'))
    const graph = buildGraph(index, buildLinkTargets(index))
    expect(graph.edges).toEqual([{ from: join(VAULT, 'One.md'), to: join(VAULT, 'Two.md') }])
  })

  it('draws nothing for a link to a note nobody has written', () => {
    const index = indexOf(note('One.md', { links: [linkTo('Never written')] }))
    expect(buildGraph(index, buildLinkTargets(index)).edges).toEqual([])
  })

  it('counts a mutual link once', () => {
    const index = indexOf(
      note('One.md', { links: [linkTo('Two')] }),
      note('Two.md', { links: [linkTo('One')] }),
    )
    expect(buildGraph(index, buildLinkTargets(index)).edges).toHaveLength(1)
  })

  it('counts a repeated link once', () => {
    const index = indexOf(note('One.md', { links: [linkTo('Two'), linkTo('Two')] }), note('Two.md'))
    expect(buildGraph(index, buildLinkTargets(index)).edges).toHaveLength(1)
  })

  it('ignores a note linking to itself', () => {
    const index = indexOf(note('One.md', { links: [linkTo('One')] }))
    expect(buildGraph(index, buildLinkTargets(index)).edges).toEqual([])
  })

  it('follows an alias to the note it names', () => {
    const index = indexOf(
      note('One.md', { links: [linkTo('T')] }),
      note('Two.md', { frontmatter: { aliases: ['T'] } }),
    )
    expect(buildGraph(index, buildLinkTargets(index)).edges).toEqual([
      { from: join(VAULT, 'One.md'), to: join(VAULT, 'Two.md') },
    ])
  })

  it('is empty for an empty vault', () => {
    expect(buildGraph(new Map(), {})).toEqual({ nodes: [], edges: [] })
  })
})
