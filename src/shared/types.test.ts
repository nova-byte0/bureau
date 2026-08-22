import { describe, expect, it } from 'vitest'
import { draftIn, gmailThreadKey, googleEventKey, replyHeading } from './types'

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
