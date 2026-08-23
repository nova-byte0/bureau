import { describe, expect, it } from 'vitest'
import type { MailThread } from '../shared/types'
import {
  addressesIn,
  attachmentsIn,
  bodyIn,
  clip,
  decodeBody,
  decodeEntities,
  displayName,
  headerValue,
  inboxQuery,
  isThreadId,
  needsReply,
  normalisePlain,
  parseMessage,
  parseThreadMessages,
  readMessage,
  readThread,
  sortThreads,
  textFromHtml,
  threadFor,
  threadIdsFrom,
  withoutQuotedTrailer,
  mailRefusal,
} from './gmail'

/** Invented, like every fixture in this repo. */
const ME = 'you@example.com'

function header(name: string, value: string): { name: string; value: string } {
  return { name, value }
}

/** A Gmail message as the metadata format returns one. */
function message(options: {
  readonly id?: string
  readonly from?: string
  readonly to?: string
  readonly cc?: string
  readonly subject?: string
  readonly at?: number
  readonly labels?: readonly string[]
  readonly unsubscribe?: boolean
  readonly snippet?: string
}): unknown {
  const headers = [
    header('From', options.from ?? 'Someone Else <them@example.com>'),
    header('To', options.to ?? ME),
    header('Subject', options.subject ?? 'A subject'),
  ]
  if (options.cc !== undefined) headers.push(header('Cc', options.cc))
  if (options.unsubscribe === true) {
    headers.push(header('List-Unsubscribe', '<https://example.com/stop>'))
  }
  return {
    id: options.id ?? 'm1',
    snippet: options.snippet ?? 'the first line of it',
    internalDate: String(options.at ?? 1_700_000_000_000),
    labelIds: options.labels ?? ['INBOX'],
    payload: { headers },
  }
}

describe('inboxQuery', () => {
  it('asks Gmail to do the bulk sorting it is already doing', () => {
    expect(inboxQuery()).toContain('in:inbox')
    expect(inboxQuery()).toContain('category:primary')
  })

  it('asks for nothing that could change anything', () => {
    expect(inboxQuery()).not.toMatch(/label:|is:starred/)
  })
})

describe('headerValue', () => {
  const headers = [header('From', 'a@example.com'), header('Subject', 'Hello')]

  it('finds a header', () => {
    expect(headerValue(headers, 'Subject')).toBe('Hello')
  })

  it('does not care about case, because senders do not', () => {
    expect(headerValue(headers, 'subject')).toBe('Hello')
  })

  it.each([
    ['a header that is not there', 'Cc'],
    ['headers that are not a list', 'From'],
  ])('gives null for %s', (label, name) => {
    expect(headerValue(label.includes('not a list') ? 'nonsense' : headers, name)).toBeNull()
  })
})

describe('addressesIn', () => {
  it('reads a bare address', () => {
    expect(addressesIn('them@example.com')).toEqual(['them@example.com'])
  })

  it('reads an address out of a display name', () => {
    expect(addressesIn('Someone Else <them@example.com>')).toEqual(['them@example.com'])
  })

  it('reads several', () => {
    expect(addressesIn('a@example.com, B <b@example.com>')).toEqual([
      'a@example.com',
      'b@example.com',
    ])
  })

  it('does not split inside a quoted name that contains a comma', () => {
    expect(addressesIn('"Doe, Jane" <jane@example.com>, bob@example.com')).toEqual([
      'jane@example.com',
      'bob@example.com',
    ])
  })

  it('lowercases, because addresses are compared and people are inconsistent', () => {
    expect(addressesIn('Them@Example.COM')).toEqual(['them@example.com'])
  })

  it('gives nothing for nothing', () => {
    expect(addressesIn(null)).toEqual([])
    expect(addressesIn('not an address')).toEqual([])
  })
})

describe('displayName', () => {
  it('prefers the name', () => {
    expect(displayName('Someone Else <them@example.com>')).toBe('Someone Else')
  })

  it('falls back to the address when there is no name', () => {
    expect(displayName('them@example.com')).toBe('them@example.com')
  })

  it('drops the quotes people put round their own names', () => {
    expect(displayName('"Doe, Jane" <jane@example.com>')).toBe('Doe, Jane')
  })

  it('says something for a sender with nothing at all', () => {
    expect(displayName(null)).toBe('Unknown sender')
  })
})

describe('parseMessage', () => {
  it('reduces a message to what the rule needs', () => {
    const parsed = parseMessage(message({ id: 'abc', at: 1_000 }))
    expect(parsed).toMatchObject({
      id: 'abc',
      to: [ME],
      subject: 'A subject',
      at: 1_000,
      bulk: false,
      unread: false,
    })
  })

  it('notices a message you have not read', () => {
    expect(parseMessage(message({ labels: ['INBOX', 'UNREAD'] }))?.unread).toBe(true)
  })

  it('treats a List-Unsubscribe header as the machine admitting it is bulk', () => {
    expect(parseMessage(message({ unsubscribe: true }))?.bulk).toBe(true)
  })

  it.each(['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'])(
    'treats %s as bulk',
    (label) => {
      expect(parseMessage(message({ labels: ['INBOX', label] }))?.bulk).toBe(true)
    },
  )

  it('refuses a message with no id, since nothing could key it', () => {
    expect(parseMessage({ snippet: 'orphan' })).toBeNull()
  })

  it('survives a message with no date rather than inventing one', () => {
    expect(parseMessage({ id: 'a', internalDate: 'soon' })?.at).toBe(0)
  })
})

describe('needsReply', () => {
  const from = (address: string, at = 1_000): unknown =>
    message({ from: address, at, id: `m${String(at)}` })

  const thread = (...messages: readonly unknown[]): ReturnType<typeof parseThreadMessages> =>
    parseThreadMessages({ messages })

  it('says yes when they wrote last and wrote to you', () => {
    expect(needsReply(thread(from('them@example.com')), ME)).toBe(true)
  })

  it('says no when the last word was yours', () => {
    const conversation = thread(from('them@example.com', 1_000), from(ME, 2_000))
    expect(needsReply(conversation, ME)).toBe(false)
  })

  it('says yes when you spoke first and they answered', () => {
    const conversation = thread(from(ME, 1_000), from('them@example.com', 2_000))
    expect(needsReply(conversation, ME)).toBe(true)
  })

  it('orders by when messages arrived, not the order Gmail returned them', () => {
    const conversation = thread(from(ME, 2_000), from('them@example.com', 1_000))
    expect(needsReply(conversation, ME)).toBe(false)
  })

  it('says no when you were only copied in', () => {
    const copied = message({ to: 'someone@example.com', cc: ME })
    expect(needsReply(thread(copied), ME)).toBe(false)
  })

  it('says yes when you are one of several people it was sent to', () => {
    const both = message({ to: `someone@example.com, ${ME}` })
    expect(needsReply(thread(both), ME)).toBe(true)
  })

  it('says no to anything carrying an unsubscribe link', () => {
    expect(needsReply(thread(message({ unsubscribe: true })), ME)).toBe(false)
  })

  it('says no to an empty thread rather than throwing', () => {
    expect(needsReply([], ME)).toBe(false)
  })

  it('does not care whether you have read it', () => {
    const read = thread(message({ labels: ['INBOX'] }))
    const unread = thread(message({ labels: ['INBOX', 'UNREAD'] }))
    expect(needsReply(read, ME)).toBe(needsReply(unread, ME))
  })

  it('does not care what case anyone typed your address in', () => {
    expect(needsReply(thread(message({ to: 'YOU@Example.com' })), ME)).toBe(true)
  })
})

describe('threadFor', () => {
  it('turns a waiting thread into a row', () => {
    const row = threadFor(
      { id: 't1', messages: [message({ from: 'Jane <jane@example.com>', at: 1_700_000_000_000 })] },
      ME,
    )
    expect(row).toMatchObject({
      id: 't1',
      subject: 'A subject',
      from: 'Jane',
      fromAddress: 'jane@example.com',
      messageCount: 1,
    })
    expect(row?.at).toBe(new Date(1_700_000_000_000).toISOString())
  })

  it('gives back nothing for a thread that is not waiting on you', () => {
    expect(threadFor({ id: 't1', messages: [message({ from: ME })] }, ME)).toBeNull()
  })

  it('names a message that has no subject rather than leaving the row blank', () => {
    const noSubject = {
      id: 'm1',
      snippet: 'no subject line at all',
      internalDate: '1700000000000',
      labelIds: ['INBOX'],
      payload: {
        headers: [
          { name: 'From', value: 'them@example.com' },
          { name: 'To', value: ME },
        ],
      },
    }
    expect(threadFor({ id: 't1', messages: [noSubject] }, ME)?.subject).toBe('(no subject)')
  })

  it('counts the messages in the thread', () => {
    const row = threadFor(
      {
        id: 't1',
        messages: [message({ id: 'a', at: 1 }), message({ id: 'b', at: 2 })],
      },
      ME,
    )
    expect(row?.messageCount).toBe(2)
  })

  it('is unread when any message in it is', () => {
    const row = threadFor(
      {
        id: 't1',
        messages: [
          message({ id: 'a', at: 1, labels: ['INBOX', 'UNREAD'] }),
          message({ id: 'b', at: 2 }),
        ],
      },
      ME,
    )
    expect(row?.unread).toBe(true)
  })
})

describe('threadIdsFrom', () => {
  it('reads the ids out of a list', () => {
    expect(threadIdsFrom({ threads: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b'])
  })

  it.each([
    ['an empty inbox', { resultSizeEstimate: 0 }],
    ['a shape it did not expect', { threads: 'none' }],
    ['null', null],
  ])('reads %s as nothing waiting', (_label, value) => {
    expect(threadIdsFrom(value)).toEqual([])
  })
})

describe('sortThreads', () => {
  const row = (id: string, at: string): MailThread => ({
    id,
    subject: 'A subject',
    from: 'Someone Else',
    fromAddress: 'them@example.com',
    snippet: 'the first line of it',
    at,
    unread: false,
    messageCount: 1,
  })

  const older = row('older', '2026-08-01T09:00:00.000Z')
  const newer = row('newer', '2026-08-21T09:00:00.000Z')

  it('puts the most recent first', () => {
    expect(sortThreads([older, newer]).map((thread) => thread.id)).toEqual(['newer', 'older'])
  })

  it('leaves the list it was given alone', () => {
    const given = [older, newer]
    sortThreads(given)
    expect(given.map((thread) => thread.id)).toEqual(['older', 'newer'])
  })
})

/* ---- reading one thread -------------------------------------------------- */

/** Gmail hands bodies over base64url encoded, so fixtures have to as well. */
function encoded(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url')
}

function textPart(mimeType: string, text: string): unknown {
  return { mimeType, body: { data: encoded(text), size: text.length } }
}

/** A message as `format=full` returns one, body and all. */
function fullMessage(options: {
  readonly id?: string
  readonly from?: string
  readonly subject?: string
  readonly at?: number
  readonly payload?: unknown
}): unknown {
  return {
    id: options.id ?? 'm1',
    snippet: 'the first line of it',
    internalDate: String(options.at ?? 1_700_000_000_000),
    labelIds: ['INBOX'],
    payload: {
      mimeType: 'text/plain',
      headers: [
        header('From', options.from ?? 'Someone Else <them@example.com>'),
        header('To', ME),
        header('Subject', options.subject ?? 'A subject'),
      ],
      ...(typeof options.payload === 'object' && options.payload !== null ? options.payload : {}),
    },
  }
}

describe('isThreadId', () => {
  it('accepts what Gmail actually issues', () => {
    expect(isThreadId('18f2c9a4b7d0e1f2')).toBe(true)
    expect(isThreadId('a-B_9')).toBe(true)
  })

  it.each([
    ['nothing', ''],
    ['a path of its own', '18f2/messages'],
    ['a query of its own', '18f2?format=full'],
    ['somewhere else entirely', '../../users/someone/threads'],
    ['a full URL', 'https://example.com/'],
  ])('refuses %s', (_label, value) => {
    expect(isThreadId(value)).toBe(false)
  })

  it('refuses one longer than any id could be', () => {
    expect(isThreadId('a'.repeat(129))).toBe(false)
  })
})

describe('decodeBody', () => {
  it('reads back what Gmail encoded', () => {
    expect(decodeBody(encoded('Hello — you there?'))).toBe('Hello — you there?')
  })

  it.each([
    ['a missing body', undefined],
    ['an empty one', ''],
    ['a shape it did not expect', { data: 'no' }],
  ])('reads %s as no text', (_label, value) => {
    expect(decodeBody(value)).toBe('')
  })
})

describe('bodyIn', () => {
  it('takes the plain text when there is some', () => {
    expect(bodyIn(textPart('text/plain', 'Just the words.'))).toEqual({
      text: 'Just the words.',
      html: false,
    })
  })

  it('prefers plain text to the HTML beside it, whichever came first', () => {
    const alternative = {
      mimeType: 'multipart/alternative',
      parts: [textPart('text/html', '<p>Marked up</p>'), textPart('text/plain', 'Plain')],
    }
    expect(bodyIn(alternative)).toEqual({ text: 'Plain', html: false })
  })

  it('falls back to HTML when that is all there is', () => {
    const only = { mimeType: 'multipart/alternative', parts: [textPart('text/html', '<p>Hi</p>')] }
    expect(bodyIn(only)).toEqual({ text: '<p>Hi</p>', html: true })
  })

  it('ignores an empty text part sent beside a real HTML one', () => {
    const both = {
      mimeType: 'multipart/alternative',
      parts: [textPart('text/plain', '   \n  '), textPart('text/html', '<p>The message</p>')],
    }
    expect(bodyIn(both)).toEqual({ text: '<p>The message</p>', html: true })
  })

  it('finds the body however deep the parts are nested', () => {
    const nested = {
      mimeType: 'multipart/mixed',
      parts: [
        {
          mimeType: 'multipart/alternative',
          parts: [textPart('text/plain', 'Down here')],
        },
      ],
    }
    expect(bodyIn(nested)).toEqual({ text: 'Down here', html: false })
  })

  it('never reads an attachment as the body, nor anything inside one', () => {
    const withFile = {
      mimeType: 'multipart/mixed',
      parts: [
        { ...(textPart('text/plain', 'Not the message') as object), filename: 'notes.txt' },
        {
          filename: 'forwarded.eml',
          mimeType: 'message/rfc822',
          parts: [textPart('text/plain', 'Not the message either')],
        },
      ],
    }
    expect(bodyIn(withFile)).toBeNull()
  })

  it('reads a message with no text at all as none', () => {
    expect(bodyIn({ mimeType: 'multipart/mixed', parts: [] })).toBeNull()
  })
})

describe('attachmentsIn', () => {
  it('names what somebody meant to send', () => {
    const payload = {
      mimeType: 'multipart/mixed',
      parts: [
        textPart('text/plain', 'See attached.'),
        { filename: 'budget.xlsx', mimeType: 'application/vnd.ms-excel', body: { size: 40_960 } },
      ],
    }
    expect(attachmentsIn(payload)).toEqual([
      { name: 'budget.xlsx', mimeType: 'application/vnd.ms-excel', bytes: 40_960 },
    ])
  })

  it('leaves out the logo in somebody signature', () => {
    const payload = {
      mimeType: 'multipart/related',
      parts: [
        {
          filename: 'logo.png',
          mimeType: 'image/png',
          body: { size: 2048 },
          headers: [header('Content-Id', '<logo@example.com>')],
        },
      ],
    }
    expect(attachmentsIn(payload)).toEqual([])
  })

  it('reports no size rather than a wrong one', () => {
    const payload = { mimeType: 'multipart/mixed', parts: [{ filename: 'a.pdf' }] }
    expect(attachmentsIn(payload)).toEqual([
      { name: 'a.pdf', mimeType: 'application/octet-stream', bytes: 0 },
    ])
  })
})

describe('decodeEntities', () => {
  it('knows the ones worth knowing', () => {
    expect(decodeEntities('Tom &amp; Jerry &mdash; again')).toBe('Tom & Jerry — again')
  })

  it('reads numbers, in either base', () => {
    expect(decodeEntities('&#8212;&#x2014;')).toBe('——')
  })

  it('leaves alone what it does not know', () => {
    expect(decodeEntities('&zwnj;')).toBe('&zwnj;')
  })

  it('decodes once, so an escaped entity stays escaped', () => {
    expect(decodeEntities('&amp;lt;')).toBe('&lt;')
  })
})

describe('textFromHtml', () => {
  it('keeps the words and drops the markup', () => {
    expect(textFromHtml('<p>Are we still on for <b>Tuesday</b>?</p>')).toBe(
      'Are we still on for Tuesday?',
    )
  })

  it('throws away scripts and styles whole, not just their tags', () => {
    const html = '<style>.a{color:red}</style><p>Hello</p><script>alert(1)</script>'
    expect(textFromHtml(html)).toBe('Hello')
  })

  it('breaks lines where the markup did', () => {
    expect(textFromHtml('<p>One</p><p>Two<br>Three</p>')).toBe('One\n\nTwo\nThree')
  })

  it('turns a list into something that reads as one', () => {
    expect(textFromHtml('<ul><li>First</li><li>Second</li></ul>')).toBe('- First\n- Second')
  })

  it('leaves somebody writing about a tag with their words intact', () => {
    expect(textFromHtml('<p>Put a &lt;script&gt; in it</p>')).toBe('Put a <script> in it')
  })

  it('collapses the whitespace HTML would have collapsed', () => {
    expect(textFromHtml('<p>Too      many\n\n   spaces</p>')).toBe('Too many spaces')
  })

  it('never leaves anything that could be read as a tag', () => {
    expect(textFromHtml('<img src="https://tracker.example.com/pixel.gif">Read')).not.toContain('<')
  })
})

describe('normalisePlain', () => {
  it('makes the line endings ours and leaves the rest alone', () => {
    expect(normalisePlain('One\r\nTwo\r\n\r\nThree   ')).toBe('One\nTwo\n\nThree')
  })
})

describe('withoutQuotedTrailer', () => {
  it('leaves a message with nothing quoted whole', () => {
    expect(withoutQuotedTrailer('Just a note.')).toEqual({ body: 'Just a note.', quoted: null })
  })

  it('cuts at the line Gmail writes above a quote', () => {
    const text = [
      'Tuesday works.',
      '',
      'On Fri, 21 Aug 2026 at 09:14, Jane Doe <jane@example.com> wrote:',
      '> Are we still on?',
    ].join('\n')
    const split = withoutQuotedTrailer(text)
    expect(split.body).toBe('Tuesday works.')
    expect(split.quoted).toContain('Are we still on?')
  })

  it('cuts at that line even when the mailer wrapped it', () => {
    const text = [
      'Tuesday works.',
      '',
      'On Fri, 21 Aug 2026 at 09:14, Jane Doe <jane@example.com>',
      'wrote:',
      '> Are we still on?',
    ].join('\n')
    expect(withoutQuotedTrailer(text).body).toBe('Tuesday works.')
  })

  it('cuts at the top of a run of quoted lines, not the bottom', () => {
    const text = ['Yes.', '', '> Line one', '> Line two', '', '> Line three'].join('\n')
    const split = withoutQuotedTrailer(text)
    expect(split.body).toBe('Yes.')
    expect(split.quoted).toBe('> Line one\n> Line two\n\n> Line three')
  })

  it.each([
    ['Outlook drawing a rule', '____________________________'],
    ['the original message banner', '-----Original Message-----'],
  ])('cuts at %s', (_label, marker) => {
    const text = ['Noted, thanks.', '', marker, 'From: Jane Doe', 'Sent: Friday'].join('\n')
    expect(withoutQuotedTrailer(text).body).toBe('Noted, thanks.')
  })

  it('cuts at a repeated header block with no rule above it', () => {
    const text = [
      'Noted.',
      '',
      'From: Jane Doe <jane@example.com>',
      'Sent: 21 August 2026 09:14',
      'To: You',
    ].join('\n')
    expect(withoutQuotedTrailer(text).body).toBe('Noted.')
  })

  it('leaves a forward whole, because a forward is the message', () => {
    const text = ['Thought you should see this.', '', 'Begin forwarded message:', 'Hello all'].join(
      '\n',
    )
    expect(withoutQuotedTrailer(text).quoted).toBeNull()
  })

  it('leaves a message that is only a quote whole rather than emptying it', () => {
    const text = ['> Are we still on?', '', 'Yes — see below.'].join('\n')
    expect(withoutQuotedTrailer(text)).toEqual({ body: text, quoted: null })
  })

  it('does not cut on a line that merely starts with On', () => {
    const text = 'On Tuesday I will be out of the office.'
    expect(withoutQuotedTrailer(text).quoted).toBeNull()
  })
})

describe('clip', () => {
  it('leaves a short message alone', () => {
    expect(clip('Short', 100)).toEqual({ text: 'Short', truncated: false })
  })

  it('cuts a long one at a line break rather than mid-word', () => {
    const text = `${'a'.repeat(60)}\n${'b'.repeat(60)}`
    const cut = clip(text, 80)
    expect(cut.truncated).toBe(true)
    expect(cut.text).toBe('a'.repeat(60))
  })

  it('cuts at the limit when there is no line break to cut at', () => {
    const cut = clip('a'.repeat(200), 50)
    expect(cut.text).toHaveLength(50)
    expect(cut.truncated).toBe(true)
  })
})

describe('readMessage', () => {
  it('reads a plain message into what the view needs', () => {
    const message = fullMessage({
      from: 'Jane Doe <jane@example.com>',
      payload: textPart('text/plain', 'Are we still on for Tuesday?'),
    })
    expect(readMessage(message, ME)).toMatchObject({
      id: 'm1',
      from: 'Jane Doe',
      fromAddress: 'jane@example.com',
      body: 'Are we still on for Tuesday?',
      converted: false,
      truncated: false,
      quoted: null,
      fromMe: false,
      attachments: [],
    })
  })

  it('says so when it had to flatten HTML', () => {
    const message = fullMessage({ payload: textPart('text/html', '<p>Marked up</p>') })
    expect(readMessage(message, ME)).toMatchObject({ body: 'Marked up', converted: true })
  })

  it('knows which messages are yours', () => {
    const message = fullMessage({ from: `You <${ME}>` })
    expect(readMessage(message, ME)?.fromMe).toBe(true)
  })

  it('shows no text rather than pretending, when there is none', () => {
    const message = fullMessage({ payload: { parts: [{ filename: 'a.pdf' }] } })
    expect(readMessage(message, ME)).toMatchObject({ body: '', attachments: [{ name: 'a.pdf' }] })
  })

  it('reads nothing out of something that is not a message', () => {
    expect(readMessage({ snippet: 'no id' }, ME)).toBeNull()
  })
})

describe('readThread', () => {
  const thread = {
    id: 't1',
    messages: [
      fullMessage({
        id: 'later',
        at: 1_700_000_100_000,
        subject: 'Re: Tuesday',
        payload: textPart('text/plain', 'Second'),
      }),
      fullMessage({
        id: 'first',
        at: 1_700_000_000_000,
        subject: 'Tuesday',
        payload: textPart('text/plain', 'First'),
      }),
    ],
  }

  it('puts the messages oldest first, whatever order they arrived in', () => {
    expect(readThread(thread, ME)?.messages.map((message) => message.id)).toEqual([
      'first',
      'later',
    ])
  })

  it('takes the subject the thread started with, not the newest Re:', () => {
    expect(readThread(thread, ME)?.subject).toBe('Tuesday')
  })

  it('says so when nobody gave it a subject', () => {
    const untitled = { id: 't2', messages: [fullMessage({ subject: '' })] }
    expect(readThread(untitled, ME)?.subject).toBe('(no subject)')
  })

  it('reads nothing out of something that is not a thread', () => {
    expect(readThread({ messages: [] }, ME)).toBeNull()
  })
})

describe('mailRefusal', () => {
  const disabled = JSON.stringify({
    error: {
      code: 403,
      message:
        'Gmail API has not been used in project 000000000000 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=000000000000 then retry.',
    },
  })

  it('says which 403 this is, rather than guessing at consent', () => {
    expect(mailRefusal(403, disabled)).toBe(
      'Google refused to hand over the mail (403: Gmail API has not been used in project 000000000000 before or it is disabled).',
    )
  })

  it('keeps only the first sentence, not the console link', () => {
    expect(mailRefusal(403, disabled)).not.toContain('http')
  })

  it('falls back to the bare status when the body says nothing useful', () => {
    expect(mailRefusal(403, '{}')).toBe('Google refused to hand over the mail (403).')
    expect(mailRefusal(403, 'not json at all')).toBe('Google refused to hand over the mail (403).')
  })

  it('reads any other status as would-not rather than refused', () => {
    expect(mailRefusal(500, '{}')).toBe('Google would not hand over the mail (500).')
  })
})
