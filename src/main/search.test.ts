import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseNote } from './parse'
import { withCarried } from './vault'
import {
  dailyNoteDate,
  openTaskLines,
  previousDaily,
  notesClaiming,
  notesWithTag,
  recentDailyTasks,
  search,
  tagIndex,
} from './search'
import type { IndexedNote } from './vault'

const VAULT = join('C:', 'vault')

/** An indexed note, invented, with a title and some text. */
function note(
  relativePath: string,
  text: string,
  extra: { title?: string; tags?: readonly string[] } = {},
): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  return [
    path,
    {
      path,
      relativePath,
      text,
      parsed: {
        title: extra.title ?? relativePath.replace(/\.md$/, ''),
        frontmatter: null,
        headings: [],
        links: [],
        tasks: [],
        tags: extra.tags ?? [],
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

describe('the tag index', () => {
  it('counts how many notes carry each tag', () => {
    const index = indexOf(
      note('One.md', '', { tags: ['work', 'urgent'] }),
      note('Two.md', '', { tags: ['work'] }),
    )
    expect(tagIndex(index)).toEqual([
      { tag: 'work', count: 2 },
      { tag: 'urgent', count: 1 },
    ])
  })

  it('puts the most used first, then alphabetically', () => {
    const index = indexOf(
      note('One.md', '', { tags: ['b', 'a', 'common'] }),
      note('Two.md', '', { tags: ['common'] }),
    )
    expect(tagIndex(index).map((entry) => entry.tag)).toEqual(['common', 'a', 'b'])
  })

  it('is empty when nothing is tagged', () => {
    expect(tagIndex(indexOf(note('One.md', 'no tags here')))).toEqual([])
  })

  it('keeps nested tags separate from their parent', () => {
    const index = indexOf(note('One.md', '', { tags: ['work', 'work/admin'] }))
    expect(
      tagIndex(index)
        .map((entry) => entry.tag)
        .sort(),
    ).toEqual(['work', 'work/admin'])
  })
})

describe('notes carrying a tag', () => {
  it('finds them', () => {
    const index = indexOf(
      note('One.md', '', { tags: ['work'] }),
      note('Two.md', '', { tags: ['home'] }),
    )
    expect(notesWithTag(index, 'work').map((n) => n.relativePath)).toEqual(['One.md'])
  })

  it('ignores case', () => {
    const index = indexOf(note('One.md', '', { tags: ['Work'] }))
    expect(notesWithTag(index, 'work')).toHaveLength(1)
  })

  it('does not collect nested tags into the parent', () => {
    const index = indexOf(
      note('One.md', '', { tags: ['work'] }),
      note('Two.md', '', { tags: ['work/admin'] }),
    )
    expect(notesWithTag(index, 'work').map((n) => n.relativePath)).toEqual(['One.md'])
  })

  it('returns them in a stable order', () => {
    const index = indexOf(note('b.md', '', { tags: ['t'] }), note('a.md', '', { tags: ['t'] }))
    expect(notesWithTag(index, 't').map((n) => n.relativePath)).toEqual(['a.md', 'b.md'])
  })

  it('is empty for a tag nobody used, or no tag at all', () => {
    const index = indexOf(note('One.md', '', { tags: ['work'] }))
    expect(notesWithTag(index, 'nope')).toEqual([])
    expect(notesWithTag(index, '  ')).toEqual([])
  })
})

/** An indexed note with tasks on it, which is what Today reads. */
function daily(
  relativePath: string,
  tasks: readonly { text: string; done: boolean; line: number }[],
): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  return [
    path,
    {
      path,
      relativePath,
      text: '',
      parsed: {
        title: relativePath.replace(/\.md$/, ''),
        frontmatter: null,
        headings: [],
        links: [],
        tasks,
        tags: [],
      },
    },
  ]
}

describe('dailyNoteDate', () => {
  it('reads the date out of a daily note path', () => {
    expect(dailyNoteDate('daily/2026-08-21.md')).toBe('2026-08-21')
  })

  it.each([
    ['a note that merely mentions the word', 'daily thoughts.md'],
    ['a note in another folder', 'notes/2026-08-21.md'],
    ['a note named something else in daily', 'daily/Weekly review.md'],
    ['a date that is not one', 'daily/2026-8-1.md'],
    ['a nested one', 'daily/2026/08-21.md'],
  ])('does not take %s for a daily note', (_label, relativePath) => {
    expect(dailyNoteDate(relativePath)).toBeNull()
  })
})

describe('recentDailyTasks', () => {
  const index = indexOf(
    daily('daily/2026-08-21.md', [
      { text: 'tidy the desk', done: false, line: 5 },
      { text: 'book the thing', done: true, line: 6 },
    ]),
    daily('daily/2026-08-18.md', [{ text: 'water the plants', done: false, line: 4 }]),
    daily('daily/2026-08-01.md', [{ text: 'something from weeks ago', done: false, line: 3 }]),
    note('An ordinary note.md', 'has nothing to do with today'),
  )

  it('takes the open tasks from daily notes inside the window', () => {
    const tasks = recentDailyTasks(index, '2026-08-15', '2026-08-21')
    expect(tasks.map((task) => task.text)).toEqual(['tidy the desk', 'water the plants'])
  })

  it('leaves out anything already ticked', () => {
    const tasks = recentDailyTasks(index, '2026-08-15', '2026-08-21')
    expect(tasks.some((task) => task.text === 'book the thing')).toBe(false)
  })

  it('leaves out days outside the window', () => {
    const tasks = recentDailyTasks(index, '2026-08-15', '2026-08-21')
    expect(tasks.some((task) => task.text === 'something from weeks ago')).toBe(false)
  })

  it('includes both ends of the window', () => {
    const tasks = recentDailyTasks(index, '2026-08-18', '2026-08-21')
    expect(tasks).toHaveLength(2)
  })

  it('ignores tasks in notes that are not daily notes', () => {
    const withOrdinary = indexOf(
      daily('daily/2026-08-21.md', [{ text: 'a daily task', done: false, line: 1 }]),
      [
        join(VAULT, 'Project.md'),
        {
          path: join(VAULT, 'Project.md'),
          relativePath: 'Project.md',
          text: '',
          parsed: {
            title: 'Project',
            frontmatter: null,
            headings: [],
            links: [],
            tasks: [{ text: 'a task in an ordinary note', done: false, line: 2 }],
            tags: [],
          },
        },
      ],
    )
    expect(recentDailyTasks(withOrdinary, '2026-08-15', '2026-08-21').map((t) => t.text)).toEqual([
      'a daily task',
    ])
  })

  it('skips the empty task the template writes, so it is not a blank row', () => {
    const withTemplate = indexOf(
      daily('daily/2026-08-21.md', [
        { text: '', done: false, line: 3 },
        { text: '   ', done: false, line: 4 },
        { text: 'a real one', done: false, line: 5 },
      ]),
    )
    expect(recentDailyTasks(withTemplate, '2026-08-15', '2026-08-21')).toHaveLength(1)
  })

  it('puts the most recent day first, and keeps a day in the order it was written', () => {
    const ordered = indexOf(
      daily('daily/2026-08-19.md', [{ text: 'older', done: false, line: 1 }]),
      daily('daily/2026-08-21.md', [
        { text: 'second line', done: false, line: 9 },
        { text: 'first line', done: false, line: 4 },
      ]),
    )
    expect(recentDailyTasks(ordered, '2026-08-15', '2026-08-21').map((t) => t.text)).toEqual([
      'first line',
      'second line',
      'older',
    ])
  })

  it('says where each task came from, so it can be opened at its line', () => {
    const [task] = recentDailyTasks(index, '2026-08-21', '2026-08-21')
    expect(task).toMatchObject({
      relativePath: 'daily/2026-08-21.md',
      line: 5,
      date: '2026-08-21',
    })
    expect(task?.path).toBe(join(VAULT, 'daily', '2026-08-21.md'))
  })

  it('finds nothing in an empty vault rather than failing', () => {
    expect(recentDailyTasks(indexOf(), '2026-08-15', '2026-08-21')).toEqual([])
  })
})

/** An indexed note with frontmatter, which is where a claim on an event lives. */
function claiming(
  relativePath: string,
  frontmatter: Record<string, unknown> | null,
): [string, IndexedNote] {
  const path = join(VAULT, ...relativePath.split('/'))
  return [
    path,
    {
      path,
      relativePath,
      text: '',
      parsed: {
        title: relativePath.replace(/\.md$/, ''),
        frontmatter,
        headings: [],
        links: [],
        tasks: [],
        tags: [],
      },
    },
  ]
}

describe('notesClaiming', () => {
  it('finds the note that claims an event', () => {
    const index = indexOf(claiming('Design review 2026-08-21.md', { event: 'google:abc123' }))
    expect(notesClaiming(index, 'event')).toEqual({
      'google:abc123': join(VAULT, 'Design review 2026-08-21.md'),
    })
  })

  it('finds the note that claims a mail thread', () => {
    const index = indexOf(claiming('The quarterly numbers.md', { message: 'gmail:abc123' }))
    expect(notesClaiming(index, 'message')).toEqual({
      'gmail:abc123': join(VAULT, 'The quarterly numbers.md'),
    })
  })

  it('keeps the two kinds of claim apart', () => {
    const index = indexOf(
      claiming('A meeting.md', { event: 'google:abc' }),
      claiming('A thread.md', { message: 'gmail:abc' }),
    )
    expect(notesClaiming(index, 'event')).toEqual({ 'google:abc': join(VAULT, 'A meeting.md') })
    expect(notesClaiming(index, 'message')).toEqual({ 'gmail:abc': join(VAULT, 'A thread.md') })
  })

  it('ignores notes with no frontmatter at all', () => {
    expect(notesClaiming(indexOf(claiming('An ordinary note.md', null)), 'event')).toEqual({})
  })

  it('ignores frontmatter that says nothing about an event', () => {
    expect(notesClaiming(indexOf(claiming('Note.md', { aliases: ['thing'] })), 'event')).toEqual({})
  })

  it.each([
    ['a number', 42],
    ['a list', ['google:abc']],
    ['an empty string', ''],
    ['null', null],
  ])('ignores an event key that is %s', (_label, value) => {
    expect(notesClaiming(indexOf(claiming('Note.md', { event: value })), 'event')).toEqual({})
  })

  it('keeps claims on different events apart', () => {
    const index = indexOf(
      claiming('One.md', { event: 'google:one' }),
      claiming('Two.md', { event: 'google:two' }),
    )
    expect(Object.keys(notesClaiming(index, 'event')).sort()).toEqual(['google:one', 'google:two'])
  })

  it('picks the same one every time when two notes claim the same event', () => {
    const index = indexOf(
      claiming('Zebra.md', { event: 'google:abc' }),
      claiming('Apple.md', { event: 'google:abc' }),
    )
    expect(notesClaiming(index, 'event')['google:abc']).toBe(join(VAULT, 'Apple.md'))
    expect(notesClaiming(index, 'event')).toEqual(notesClaiming(index, 'event'))
  })

  it('finds nothing in an empty vault', () => {
    expect(notesClaiming(indexOf(), 'event')).toEqual({})
  })
})

/**
 * A daily note built the way the app builds one: real text through the real
 * parser. The `daily` above hands its tasks in ready-made; these rules read
 * the ones the parser finds, and the line each was written on.
 */
function dailyFile(date: string, ...lines: string[]): [string, IndexedNote] {
  const relativePath = `daily/${date}.md`
  const path = join(VAULT, ...relativePath.split('/'))
  const text = lines.join('\n')
  return [path, { path, relativePath, text, parsed: parseNote(text, relativePath) }]
}

describe('carrying yesterday forward', () => {
  describe('finding the day before', () => {
    it('is null in a vault with no daily notes', () => {
      expect(previousDaily(indexOf(note('Ideas.md', '- [ ] something')), '2026-03-25')).toBeNull()
    })

    it('finds yesterday', () => {
      const index = indexOf(dailyFile('2026-03-24', '- [ ] a'), dailyFile('2026-03-20', '- [ ] b'))
      expect(previousDaily(index, '2026-03-25')?.relativePath).toBe('daily/2026-03-24.md')
    })

    it('reaches back past the days you did not write', () => {
      // A Monday that only looked at Sunday would drop everything from Friday.
      const index = indexOf(
        dailyFile('2026-03-20', '- [ ] friday'),
        dailyFile('2026-03-10', '- [ ] older'),
      )
      expect(previousDaily(index, '2026-03-23')?.relativePath).toBe('daily/2026-03-20.md')
    })

    it('never offers today itself, or a note from the future', () => {
      const index = indexOf(
        dailyFile('2026-03-25', '- [ ] today'),
        dailyFile('2026-03-26', '- [ ] ahead'),
      )
      expect(previousDaily(index, '2026-03-25')).toBeNull()
    })
  })

  describe('what gets carried', () => {
    it('takes the unfinished ones', () => {
      const [, yesterday] = dailyFile(
        '2026-03-24',
        '# Monday',
        '',
        '- [ ] ring the bank',
        '- [x] post it',
      )
      expect(openTaskLines(yesterday)).toEqual(['- [ ] ring the bank'])
    })

    it('leaves the blank one the template writes for you', () => {
      const [, yesterday] = dailyFile('2026-03-24', '# Monday', '', '- [ ] ', '- [ ] real one')
      expect(openTaskLines(yesterday)).toEqual(['- [ ] real one'])
    })

    it('carries the line exactly, not a tidied version of it', () => {
      // Indentation, a tag and a link all survive, because what moves is the
      // line you wrote rather than something rebuilt from its parts.
      const [, yesterday] = dailyFile(
        '2026-03-24',
        '- [ ] parent',
        '  - [ ] child #urgent [[Ideas]]',
      )
      expect(openTaskLines(yesterday)).toEqual(['- [ ] parent', '  - [ ] child #urgent [[Ideas]]'])
    })

    it('has nothing to say about a day with nothing open', () => {
      const [, yesterday] = dailyFile('2026-03-24', '# Monday', '', 'Just prose.')
      expect(openTaskLines(yesterday)).toEqual([])
    })
  })

  describe('putting them in today', () => {
    it('leaves the note alone when there is nothing to carry', () => {
      expect(withCarried('# 2026-03-25\n\n- [ ] \n', [])).toBe('# 2026-03-25\n\n- [ ] \n')
    })

    it('appends them after the template, in the order they were written', () => {
      expect(withCarried('# 2026-03-25\n\n- [ ] \n', ['- [ ] a', '- [ ] b'])).toBe(
        '# 2026-03-25\n\n- [ ] \n\n- [ ] a\n- [ ] b\n',
      )
    })

    it('does not stack blank lines when the template ends in several', () => {
      expect(withCarried('# 2026-03-25\n\n\n\n', ['- [ ] a'])).toBe('# 2026-03-25\n\n- [ ] a\n')
    })

    it('keeps the template above them, whatever the template is', () => {
      const template = '---\nkind: daily\n---\n\n# 2026-03-25\n\n## Morning\n'
      expect(withCarried(template, ['- [ ] a']).startsWith(template.trimEnd())).toBe(true)
    })
  })
})
