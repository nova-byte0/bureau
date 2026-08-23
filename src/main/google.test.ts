import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  CALENDAR_SCOPE,
  MAIL_SCOPE,
  authorizeUrl,
  dayWindow,
  hasScope,
  describeAuthError,
  emailFrom,
  escapeHtml,
  needsRefresh,
  parseCallback,
  parseEvents,
  parseTokens,
  pkceChallenge,
  randomUrlSafe,
  serializeTokens,
  tokenRefusal,
  tokensAfterRefresh,
  tokensFrom,
} from './google'

/** Invented, like every fixture here. Nothing real goes in the repo. */
const CLIENT_ID = '000000000000-invented.apps.googleusercontent.com'

describe('pkceChallenge', () => {
  it('is the base64url SHA-256 of the verifier, unpadded', () => {
    const verifier = 'a-verifier-nobody-else-has'
    const expected = createHash('sha256').update(verifier).digest('base64url')
    expect(pkceChallenge(verifier)).toBe(expected)
    expect(pkceChallenge(verifier)).not.toContain('=')
  })

  it('gives different challenges for different verifiers', () => {
    expect(pkceChallenge('one')).not.toBe(pkceChallenge('two'))
  })
})

describe('randomUrlSafe', () => {
  it('produces something long enough and safe in a URL', () => {
    const value = randomUrlSafe()
    expect(value.length).toBeGreaterThanOrEqual(43)
    expect(value).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('does not repeat itself', () => {
    expect(randomUrlSafe()).not.toBe(randomUrlSafe())
  })
})

describe('authorizeUrl', () => {
  const url = new URL(
    authorizeUrl({
      clientId: CLIENT_ID,
      redirectUri: 'http://127.0.0.1:49152/',
      challenge: 'a-challenge',
      state: 'a-state',
    }),
  )

  it('goes to Google', () => {
    expect(url.origin).toBe('https://accounts.google.com')
  })

  it.each([
    ['client_id', CLIENT_ID],
    ['redirect_uri', 'http://127.0.0.1:49152/'],
    ['response_type', 'code'],
    ['code_challenge', 'a-challenge'],
    ['code_challenge_method', 'S256'],
    ['state', 'a-state'],
  ])('carries %s', (key, value) => {
    expect(url.searchParams.get(key)).toBe(value)
  })

  it('asks for a refresh token rather than an hour of access', () => {
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
  })

  it('asks to read the calendar and the mail, and nothing that could write to either', () => {
    const scopes = (url.searchParams.get('scope') ?? '').split(' ')
    expect(scopes).toContain(MAIL_SCOPE)
    expect(scopes.some((scope) => scope.endsWith('/auth/gmail.modify'))).toBe(false)
    expect(scopes.some((scope) => scope.endsWith('/auth/gmail.send'))).toBe(false)
    expect(scopes).toContain('https://www.googleapis.com/auth/calendar.readonly')
    expect(scopes).toContain('https://www.googleapis.com/auth/userinfo.email')
    expect(scopes.some((scope) => scope.endsWith('/auth/calendar'))).toBe(false)
    expect(scopes.some((scope) => scope.includes('.events'))).toBe(false)
  })
})

describe('parseCallback', () => {
  it('reads the code out of the redirect Google sends', () => {
    expect(parseCallback('/?code=4/an-invented-code&state=s', 's')).toEqual({
      code: '4/an-invented-code',
    })
  })

  it('reads it whatever path it arrives on', () => {
    expect(parseCallback('/callback?code=c&state=s', 's')).toEqual({ code: 'c' })
  })

  it.each([
    ['a favicon request', '/favicon.ico'],
    ['the bare root', '/'],
    ['something else entirely', '/?hello=there'],
    ['nonsense', '\\\\'],
  ])('ignores %s rather than settling the flow', (_label, requestUrl) => {
    expect(parseCallback(requestUrl, 's')).toBeNull()
  })

  it('refuses a code whose state is not the one we sent', () => {
    const result = parseCallback('/?code=c&state=somebody-elses', 's')
    expect(result).not.toBeNull()
    expect(result).toHaveProperty('error')
  })

  it('refuses a code with no state at all', () => {
    expect(parseCallback('/?code=c', 's')).toHaveProperty('error')
  })

  it('reports a refusal in words rather than a code', () => {
    expect(parseCallback('/?error=access_denied&state=s', 's')).toEqual({
      error: 'Access was not granted.',
    })
  })

  it('checks the state before believing an error too', () => {
    expect(parseCallback('/?error=access_denied&state=wrong', 's')).not.toEqual({
      error: 'Access was not granted.',
    })
  })

  it('refuses a callback carrying an empty code', () => {
    expect(parseCallback('/?code=&state=s', 's')).toHaveProperty('error')
  })
})

describe('describeAuthError', () => {
  it('says what happened when consent was declined', () => {
    expect(describeAuthError('access_denied')).toBe('Access was not granted.')
  })

  it('still says something useful for a code it has never seen', () => {
    expect(describeAuthError('invented_error')).toContain('invented_error')
  })
})

describe('escapeHtml', () => {
  it('leaves text that is only text alone', () => {
    expect(escapeHtml('Access was not granted.')).toBe('Access was not granted.')
  })

  it('turns a tag into the characters someone typed', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('escapes the ampersand first, or the escapes escape each other', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;')
  })

  it('escapes both quotes, which is what closes an attribute', () => {
    expect(escapeHtml(`"x" 'y'`)).toBe('&quot;x&quot; &#39;y&#39;')
  })
})

describe('emailFrom', () => {
  it('finds the address in a userinfo response', () => {
    expect(emailFrom({ email: 'someone@example.com', sub: '1' })).toBe('someone@example.com')
  })

  it.each([
    ['no email', { sub: '1' }],
    ['an empty email', { email: '' }],
    ['a non-string email', { email: 42 }],
    ['not an object', 'someone@example.com'],
    ['null', null],
  ])('returns null for %s', (_label, value) => {
    expect(emailFrom(value)).toBeNull()
  })
})

describe('tokensFrom', () => {
  const response = {
    access_token: 'an-access-token',
    refresh_token: 'a-refresh-token',
    expires_in: 3599,
    token_type: 'Bearer',
  }

  it('keeps what is worth keeping', () => {
    expect(tokensFrom(response, 'someone@example.com', 1_000)).toEqual({
      accessToken: 'an-access-token',
      refreshToken: 'a-refresh-token',
      expiresAt: 1_000 + 3_599_000,
      email: 'someone@example.com',
      scopes: [],
    })
  })

  it('records what consent actually granted', () => {
    const granted = { ...response, scope: `${CALENDAR_SCOPE} ${MAIL_SCOPE}` }
    const tokens = tokensFrom(granted, 'someone@example.com', 0)
    expect(tokens?.scopes).toEqual([CALENDAR_SCOPE, MAIL_SCOPE])
    expect(hasScope(tokens!, MAIL_SCOPE)).toBe(true)
  })

  it('grants nothing when Google says nothing', () => {
    expect(tokensFrom(response, 'someone@example.com', 0)?.scopes).toEqual([])
  })

  it('refuses a response with no refresh token, rather than storing an hour', () => {
    const { refresh_token: _dropped, ...withoutRefresh } = response
    expect(tokensFrom(withoutRefresh, 'someone@example.com', 0)).toBeNull()
  })

  it('refuses a response with no access token', () => {
    const { access_token: _dropped, ...withoutAccess } = response
    expect(tokensFrom(withoutAccess, 'someone@example.com', 0)).toBeNull()
  })

  it('treats a missing lifetime as already expired rather than guessing one', () => {
    const { expires_in: _dropped, ...withoutLifetime } = response
    expect(tokensFrom(withoutLifetime, 'someone@example.com', 5_000)?.expiresAt).toBe(5_000)
  })

  it('ignores a lifetime that is not a number', () => {
    expect(
      tokensFrom({ ...response, expires_in: 'soon' }, 'someone@example.com', 0)?.expiresAt,
    ).toBe(0)
  })
})

describe('token storage', () => {
  const tokens = {
    accessToken: 'an-access-token',
    refreshToken: 'a-refresh-token',
    expiresAt: 1_700_000_000_000,
    email: 'someone@example.com',
    scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
  }

  it('survives a round trip', () => {
    expect(parseTokens(serializeTokens(tokens))).toEqual(tokens)
  })

  it('reads a token stored before scopes were recorded as granting nothing', () => {
    const old = '{"accessToken":"a","refreshToken":"r","email":"e","expiresAt":1}'
    expect(parseTokens(old)?.scopes).toEqual([])
    expect(parseTokens(old)?.accessToken).toBe('a')
  })

  it('ignores anything in the scope list that is not a scope', () => {
    const odd = `{"accessToken":"a","refreshToken":"r","email":"e","expiresAt":1,"scopes":["${CALENDAR_SCOPE}",7,null]}`
    expect(parseTokens(odd)?.scopes).toEqual([CALENDAR_SCOPE])
  })

  it.each([
    ['text that is not JSON', 'not json at all'],
    ['an empty file', ''],
    ['JSON that is not an object', '"a string"'],
    ['a record with no refresh token', '{"accessToken":"a","email":"e","expiresAt":1}'],
    ['a record with no email', '{"accessToken":"a","refreshToken":"r","expiresAt":1}'],
    ['a record with no expiry', '{"accessToken":"a","refreshToken":"r","email":"e"}'],
    [
      'a record whose expiry is not a number',
      '{"accessToken":"a","refreshToken":"r","email":"e","expiresAt":"soon"}',
    ],
  ])('reads %s as not connected rather than throwing', (_label, text) => {
    expect(parseTokens(text)).toBeNull()
  })
})

describe('needsRefresh', () => {
  const tokens = {
    accessToken: 'an-access-token',
    refreshToken: 'a-refresh-token',
    expiresAt: 10_000_000,
    email: 'someone@example.com',
    scopes: [],
  }

  it('is false while there is time left', () => {
    expect(needsRefresh(tokens, tokens.expiresAt - 10 * 60 * 1000)).toBe(false)
  })

  it('is true once it has expired', () => {
    expect(needsRefresh(tokens, tokens.expiresAt + 1)).toBe(true)
  })

  it('is true in the last minute, so a token cannot die mid-request', () => {
    expect(needsRefresh(tokens, tokens.expiresAt - 30 * 1000)).toBe(true)
  })
})

describe('tokensAfterRefresh', () => {
  const previous = {
    accessToken: 'an-old-access-token',
    refreshToken: 'a-refresh-token',
    expiresAt: 1_000,
    email: 'someone@example.com',
    scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
  }

  it('keeps the refresh token, which a refresh response does not repeat', () => {
    const after = tokensAfterRefresh(previous, { access_token: 'a-new-one', expires_in: 3599 }, 0)
    expect(after?.refreshToken).toBe('a-refresh-token')
    expect(after?.accessToken).toBe('a-new-one')
    expect(after?.expiresAt).toBe(3_599_000)
  })

  it('keeps the email, which a refresh response never carries', () => {
    const after = tokensAfterRefresh(previous, { access_token: 'a-new-one' }, 0)
    expect(after?.email).toBe('someone@example.com')
  })

  it('keeps the scopes, since a refresh asks for nothing new', () => {
    const after = tokensAfterRefresh(previous, { access_token: 'a-new-one' }, 0)
    expect(after?.scopes).toEqual(previous.scopes)
  })

  it('takes the scopes when a refresh does mention them', () => {
    const after = tokensAfterRefresh(previous, { access_token: 'a', scope: MAIL_SCOPE }, 0)
    expect(after?.scopes).toEqual([MAIL_SCOPE])
  })

  it('takes a replacement refresh token when Google does send one', () => {
    const after = tokensAfterRefresh(
      previous,
      { access_token: 'a-new-one', refresh_token: 'a-newer-refresh-token' },
      0,
    )
    expect(after?.refreshToken).toBe('a-newer-refresh-token')
  })

  it('refuses a response with no access token in it', () => {
    expect(tokensAfterRefresh(previous, { expires_in: 3599 }, 0)).toBeNull()
  })
})

describe('dayWindow', () => {
  it('runs from local midnight to the next local midnight', () => {
    const now = new Date(2026, 7, 21, 14, 30)
    const { timeMin, timeMax } = dayWindow(now)
    expect(new Date(timeMin).getTime()).toBe(new Date(2026, 7, 21).getTime())
    expect(new Date(timeMax).getTime()).toBe(new Date(2026, 7, 22).getTime())
  })

  it('crosses the end of a month without arithmetic on a timestamp', () => {
    const { timeMax } = dayWindow(new Date(2026, 0, 31, 23, 59))
    expect(new Date(timeMax).getTime()).toBe(new Date(2026, 1, 1).getTime())
  })

  it('crosses the end of a year', () => {
    const { timeMax } = dayWindow(new Date(2026, 11, 31, 9, 0))
    expect(new Date(timeMax).getTime()).toBe(new Date(2027, 0, 1).getTime())
  })

  it('hands Google something it will accept', () => {
    const { timeMin } = dayWindow(new Date(2026, 7, 21))
    expect(timeMin).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })
})

describe('parseEvents', () => {
  const timed = {
    id: 'invented-1',
    summary: 'Standup',
    start: { dateTime: new Date(2026, 7, 21, 9, 30).toISOString() },
    end: { dateTime: new Date(2026, 7, 21, 9, 45).toISOString() },
  }

  it('reads a timed event', () => {
    expect(parseEvents({ items: [timed] })).toEqual([
      {
        id: 'invented-1',
        title: 'Standup',
        start: new Date(2026, 7, 21, 9, 30).toISOString(),
        end: new Date(2026, 7, 21, 9, 45).toISOString(),
        allDay: false,
        location: null,
        url: null,
      },
    ])
  })

  it('puts an all-day event at local midnight, not midnight in Greenwich', () => {
    const events = parseEvents({
      items: [
        { id: 'a', summary: 'Leave', start: { date: '2026-08-21' }, end: { date: '2026-08-22' } },
      ],
    })
    expect(events[0]?.start).toBe(new Date(2026, 7, 21).toISOString())
    expect(events[0]?.allDay).toBe(true)
  })

  it('drops an event that was cancelled after it was created', () => {
    expect(parseEvents({ items: [{ ...timed, status: 'cancelled' }] })).toEqual([])
  })

  it('drops an event you declined', () => {
    const declined = {
      ...timed,
      attendees: [
        { email: 'someone-else@example.com', responseStatus: 'accepted' },
        { email: 'you@example.com', self: true, responseStatus: 'declined' },
      ],
    }
    expect(parseEvents({ items: [declined] })).toEqual([])
  })

  it('keeps an event somebody else declined', () => {
    const declined = {
      ...timed,
      attendees: [{ email: 'someone-else@example.com', responseStatus: 'declined' }],
    }
    expect(parseEvents({ items: [declined] })).toHaveLength(1)
  })

  it('keeps an event with no summary, and gives it a name', () => {
    const { summary: _dropped, ...untitled } = timed
    expect(parseEvents({ items: [untitled] })[0]?.title).toBe('(no title)')
  })

  it('drops an event whose times cannot be understood', () => {
    expect(parseEvents({ items: [{ id: 'a', summary: 'Nonsense', start: {}, end: {} }] })).toEqual(
      [],
    )
  })

  it('drops an entry with no id, since nothing could key it', () => {
    const { id: _dropped, ...anonymous } = timed
    expect(parseEvents({ items: [anonymous] })).toEqual([])
  })

  it('puts all-day entries first and the rest in the order the day happens', () => {
    const afternoon = {
      id: 'afternoon',
      summary: 'Review',
      start: { dateTime: new Date(2026, 7, 21, 14, 0).toISOString() },
      end: { dateTime: new Date(2026, 7, 21, 15, 0).toISOString() },
    }
    const allDay = {
      id: 'all-day',
      summary: 'Leave',
      start: { date: '2026-08-21' },
      end: { date: '2026-08-22' },
    }
    const order = parseEvents({ items: [afternoon, timed, allDay] }).map((event) => event.id)
    expect(order).toEqual(['all-day', 'invented-1', 'afternoon'])
  })

  it('keeps the location and the link back to Google', () => {
    const full = { ...timed, location: 'Room 2', htmlLink: 'https://example.com/event' }
    expect(parseEvents({ items: [full] })[0]).toMatchObject({
      location: 'Room 2',
      url: 'https://example.com/event',
    })
  })

  it.each([
    ['a response with no items', {}],
    ['items that are not a list', { items: 'none' }],
    ['not an object at all', 'nothing'],
    ['null', null],
  ])('reads %s as an empty day rather than throwing', (_label, value) => {
    expect(parseEvents(value)).toEqual([])
  })

  it('skips one unreadable entry rather than losing the whole day', () => {
    expect(parseEvents({ items: [timed, null, 42, { id: 'b' }] })).toHaveLength(1)
  })
})

describe('tokenRefusal', () => {
  it('quotes the code and the description Google gave', () => {
    const body = '{"error":"invalid_client","error_description":"Unauthorized"}'
    expect(tokenRefusal(400, body)).toBe(
      'Google refused the token request (400: invalid_client — Unauthorized).',
    )
  })

  it('manages with a code and no description', () => {
    expect(tokenRefusal(400, '{"error":"invalid_grant"}')).toBe(
      'Google refused the token request (400: invalid_grant).',
    )
  })

  it('falls back to the status when the body is not JSON', () => {
    // A proxy or a captive portal will answer with HTML, and a status on its
    // own is still better than pasting a login page into the sidebar.
    expect(tokenRefusal(502, '<html>Bad gateway</html>')).toBe(
      'Google refused the token request (502).',
    )
  })

  it('falls back when the JSON says nothing about an error', () => {
    expect(tokenRefusal(400, '{"something":"else"}')).toBe(
      'Google refused the token request (400).',
    )
  })

  it('falls back for JSON that is not an object at all', () => {
    expect(tokenRefusal(400, '"a bare string"')).toBe('Google refused the token request (400).')
    expect(tokenRefusal(400, 'null')).toBe('Google refused the token request (400).')
  })
})
