import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  authorizeUrl,
  describeAuthError,
  emailFrom,
  parseCallback,
  parseTokens,
  pkceChallenge,
  randomUrlSafe,
  serializeTokens,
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

  it('asks to read the calendar and nothing that could write to it', () => {
    const scopes = (url.searchParams.get('scope') ?? '').split(' ')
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
    })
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
  }

  it('survives a round trip', () => {
    expect(parseTokens(serializeTokens(tokens))).toEqual(tokens)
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
