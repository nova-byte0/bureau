import { describe, expect, it } from 'vitest'
import {
  attachmentUrl,
  attachmentUrlPath,
  draftIn,
  gmailThreadKey,
  googleEventKey,
  isoDate,
  replyHeading,
  sameDay,
  vaultRelativeHref,
} from './types'

/**
 * The two sides of the bridge have to agree about where a draft lives: main
 * writes the section, the window reads it back to copy it. That agreement is
 * the only reason these live in shared, so it is the thing worth testing.
 */
describe('replyHeading', () => {
  it('addresses the reply to whoever you are answering', () => {
    expect(replyHeading('jane@example.com')).toBe('## Reply to jane@example.com')
  })

  it('still writes a heading when there is nobody to name', () => {
    expect(replyHeading('')).toBe('## Reply')
  })
})

describe('draftIn', () => {
  const note = [
    '---',
    "message: 'gmail:abc'",
    '---',
    '',
    '# The quarterly numbers',
    '',
    '#mail',
    '',
    '## Reply to jane@example.com',
    '',
    'Tuesday works. I will bring the figures.',
    '',
    '## What they wrote',
    '',
    '> Jane Doe · Yesterday, 17:40',
    '>',
    '> Are we still on?',
  ].join('\n')

  it('reads back exactly what was written under the heading', () => {
    expect(draftIn(note)).toBe('Tuesday works. I will bring the figures.')
  })

  it('stops at the quoted message, which is the whole point of it', () => {
    expect(draftIn(note)).not.toContain('Are we still on?')
  })

  it('leaves the rest of the note out of it', () => {
    expect(draftIn(note)).not.toContain('#mail')
    expect(draftIn(note)).not.toContain('gmail:abc')
  })

  it('finds a heading written without a name after it', () => {
    const plain = ['## Reply', '', 'Yes.'].join('\n')
    expect(draftIn(plain)).toBe('Yes.')
  })

  it('reads an empty draft as empty rather than as absent', () => {
    const empty = [
      '## Reply to jane@example.com',
      '',
      '',
      '## What they wrote',
      '',
      '> Hello',
    ].join('\n')
    expect(draftIn(empty)).toBe('')
  })

  it('reads a note with no draft in it as having none', () => {
    expect(draftIn(['# A note', '', 'Just writing.'].join('\n'))).toBeNull()
  })

  it('keeps the shape of a draft that runs to several paragraphs', () => {
    const long = ['## Reply', '', 'First line.', '', 'Second line.', '', '## What they wrote'].join(
      '\n',
    )
    expect(draftIn(long)).toBe('First line.\n\nSecond line.')
  })

  it('is not fooled by the word Reply in the prose', () => {
    expect(draftIn(['# A note', '', 'Reply to Jane about this.'].join('\n'))).toBeNull()
  })

  it('runs to the end when nothing follows the draft', () => {
    expect(draftIn(['## Reply', '', 'The whole thing.'].join('\n'))).toBe('The whole thing.')
  })
})

describe('the keys a note claims things with', () => {
  it('keeps mail and calendar apart, so two ids cannot collide', () => {
    expect(gmailThreadKey('abc')).not.toBe(googleEventKey('abc'))
  })

  it('names the provider, not just the id', () => {
    expect(gmailThreadKey('abc')).toBe('gmail:abc')
    expect(googleEventKey('abc')).toBe('google:abc')
  })
})

/**
 * A day is the other thing both sides have to agree about: main names the
 * daily note and stamps frontmatter with `isoDate`, and the window compares a
 * task's day against the same string. Both were written twice before they
 * moved here, so what these pin down is the local-time answer.
 */
describe('isoDate', () => {
  it('formats a date the way the filename needs it', () => {
    expect(isoDate(new Date(2026, 7, 21))).toBe('2026-08-21')
  })

  it('pads single-digit months and days', () => {
    expect(isoDate(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  it('uses local time, so a late evening is still today', () => {
    // 23:30 local on the 21st must not become the 22nd via UTC.
    expect(isoDate(new Date(2026, 7, 21, 23, 30))).toBe('2026-08-21')
  })

  it('uses local time in the early morning too', () => {
    expect(isoDate(new Date(2026, 7, 21, 0, 30))).toBe('2026-08-21')
  })

  it('is the day you are standing in, not the day in Greenwich', () => {
    expect(isoDate(new Date(2026, 0, 1, 23, 30))).toBe('2026-01-01')
  })
})

describe('sameDay', () => {
  it('is true across the whole of one day', () => {
    expect(sameDay(new Date(2026, 7, 21, 0, 1), new Date(2026, 7, 21, 23, 59))).toBe(true)
  })

  it('is false either side of midnight, an hour apart', () => {
    expect(sameDay(new Date(2026, 7, 21, 23, 30), new Date(2026, 7, 22, 0, 30))).toBe(false)
  })

  it('does not confuse the same day of a different month or year', () => {
    expect(sameDay(new Date(2026, 7, 21), new Date(2026, 8, 21))).toBe(false)
    expect(sameDay(new Date(2025, 7, 21), new Date(2026, 7, 21))).toBe(false)
  })
})

/**
 * Where a link in a note points, and the URL the window fetches it from. Both
 * sides of the bridge answer to these: the window builds the URL, main reads
 * it back, and the two disagreeing is a picture that silently will not load.
 */
describe('vaultRelativeHref', () => {
  it('resolves a link beside the note', () => {
    expect(vaultRelativeHref('Ideas.md', 'attachments/2026/a.png')).toBe('attachments/2026/a.png')
  })

  it('resolves a link out of the folder the note is in', () => {
    expect(vaultRelativeHref('daily/2026-08-23.md', '../attachments/2026/a.png')).toBe(
      'attachments/2026/a.png',
    )
  })

  it('is the exact inverse of the link a stored attachment gets', () => {
    // attachmentLink writes these; this reads them. A note three deep is where
    // an off-by-one in either would show up.
    expect(vaultRelativeHref('a/b/c/note.md', '../../../attachments/2026/a.png')).toBe(
      'attachments/2026/a.png',
    )
  })

  it('steps over the pieces of a path that mean nothing', () => {
    expect(vaultRelativeHref('Ideas.md', './attachments//2026/a.png')).toBe(
      'attachments/2026/a.png',
    )
  })

  it('refuses to point out of the vault', () => {
    expect(vaultRelativeHref('Ideas.md', '../secrets.txt')).toBeNull()
    expect(vaultRelativeHref('daily/note.md', '../../../../etc/hosts')).toBeNull()
  })

  it('refuses an absolute path and anything with a scheme on it', () => {
    expect(vaultRelativeHref('Ideas.md', '/etc/hosts')).toBeNull()
    expect(vaultRelativeHref('Ideas.md', 'C:\\Windows\\win.ini')).toBeNull()
    expect(vaultRelativeHref('Ideas.md', '\\\\server\\share\\file.png')).toBeNull()
    expect(vaultRelativeHref('Ideas.md', 'https://example.com/tracker.png')).toBeNull()
    expect(vaultRelativeHref('Ideas.md', 'data:image/png;base64,AAAA')).toBeNull()
    expect(vaultRelativeHref('Ideas.md', '')).toBeNull()
  })
})

describe('attachmentUrl', () => {
  it('is a URL for a picture in the vault', () => {
    expect(attachmentUrl('Ideas.md', 'attachments/2026/a.png')).toBe(
      'bureau-file://vault/attachments/2026/a.png',
    )
  })

  it('escapes a name with a space in it, which is every pasted screenshot', () => {
    expect(attachmentUrl('Ideas.md', '<attachments/2026/2026-08-23 004512.png>')).toBe(
      'bureau-file://vault/attachments/2026/2026-08-23%20004512.png',
    )
  })

  it('reads a link that was already escaped', () => {
    expect(attachmentUrl('Ideas.md', 'attachments/2026/a%20b.png')).toBe(
      'bureau-file://vault/attachments/2026/a%20b.png',
    )
  })

  it('is nothing at all for a remote image', () => {
    expect(attachmentUrl('Ideas.md', 'https://example.com/tracker.png')).toBeNull()
  })

  it('round-trips through the path main reads back out of it', () => {
    for (const href of ['attachments/2026/a.png', '<attachments/2026/a b.png>', '../a.png']) {
      const url = attachmentUrl('daily/note.md', href)
      expect(url).not.toBeNull()
      expect(attachmentUrlPath(url ?? '')).toBe(
        vaultRelativeHref('daily/note.md', href.replace(/^<|>$/g, '')),
      )
    }
  })
})

describe('attachmentUrlPath', () => {
  it('refuses a URL that is not ours', () => {
    expect(attachmentUrlPath('file:///etc/hosts')).toBeNull()
    expect(attachmentUrlPath('bureau-file://elsewhere/a.png')).toBeNull()
    expect(attachmentUrlPath('https://vault/a.png')).toBeNull()
  })

  it('refuses traversal, however it is spelled', () => {
    expect(attachmentUrlPath('bureau-file://vault/../../etc/hosts')).toBeNull()
    expect(attachmentUrlPath('bureau-file://vault/%2e%2e/%2e%2e/etc/hosts')).toBeNull()
    expect(attachmentUrlPath('bureau-file://vault/a//b.png')).toBeNull()
  })

  it('drops a query and a fragment rather than looking for a file named after them', () => {
    expect(attachmentUrlPath('bureau-file://vault/a.png?v=2')).toBe('a.png')
    expect(attachmentUrlPath('bureau-file://vault/a.png#top')).toBe('a.png')
  })

  it('refuses an empty path', () => {
    expect(attachmentUrlPath('bureau-file://vault/')).toBeNull()
  })
})
