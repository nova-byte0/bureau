/**
 * Google, read-only, and the only file that knows the name Google.
 *
 * One provider gets a file named after it. There is no interface and no
 * `connectors/` folder; both arrive with the second provider, not in
 * anticipation of one.
 *
 * This file imports nothing from Electron, which is not an accident. The parts
 * that decide something — how a verifier becomes a challenge, what a callback
 * URL means, whether a token response is usable — are ordinary functions with
 * ordinary tests. The network and the socket are a thin shell around them,
 * because logic that can only run inside a live OAuth flow is logic nobody
 * ever tests.
 */

import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'

const AUTHORIZE_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo'

/**
 * Read the calendar, and learn which account this is.
 *
 * The calendar scope is asked for now even though nothing reads a calendar
 * yet, because adding a scope later means sending you through consent again.
 * The email scope exists so the app can say *which* account is connected: a
 * connection you cannot see is the same mistake as a hotkey with no button.
 */
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
]

/** How long to leave the loopback listener open before giving up. */
const CONSENT_TIMEOUT_MS = 3 * 60 * 1000

/**
 * The OAuth client, as registered in the Google Cloud console.
 *
 * A "Desktop app" client is issued a secret, and Google's token endpoint
 * expects it — but it ships inside the application, so it is not a secret in
 * any useful sense and is not treated as one here. PKCE is what actually makes
 * the flow safe: the code that comes back is worthless without the verifier,
 * which never leaves this process.
 */
export interface GoogleClient {
  readonly clientId: string
  readonly clientSecret: string | null
}

/** What is worth keeping between launches. Encrypted at rest by the caller. */
export interface GoogleTokens {
  readonly accessToken: string
  /** The one that matters: without it, connecting again means consent again. */
  readonly refreshToken: string
  /** Epoch milliseconds. Read when something needs a live access token. */
  readonly expiresAt: number
  readonly email: string
}

/** A random string safe to put in a URL, used for both verifier and state. */
export function randomUrlSafe(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * The challenge Google is given, from the verifier it is never given.
 *
 * S256: the challenge is the SHA-256 of the verifier, base64url with no
 * padding. Anyone who intercepts the redirect gets a code they cannot spend.
 */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function authorizeUrl(options: {
  readonly clientId: string
  readonly redirectUri: string
  readonly challenge: string
  readonly state: string
}): string {
  const url = new URL(AUTHORIZE_ENDPOINT)
  url.searchParams.set('client_id', options.clientId)
  url.searchParams.set('redirect_uri', options.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', SCOPES.join(' '))
  url.searchParams.set('code_challenge', options.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', options.state)
  // Without these two, a second consent returns no refresh token at all and
  // the connection silently lasts one hour.
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')
  return url.toString()
}

export type CallbackResult = { readonly code: string } | { readonly error: string }

/** Google's error codes, in the words of someone who just clicked Cancel. */
export function describeAuthError(code: string): string {
  if (code === 'access_denied') return 'Access was not granted.'
  if (code === 'admin_policy_enforced') return 'An account policy blocked this app.'
  return `Google refused the sign-in (${code}).`
}

/**
 * What a request arriving on the loopback listener means.
 *
 * Null means "not the callback" — a browser asking for a favicon, or anything
 * else that finds the port. Those must not settle the flow, which is exactly
 * the kind of missing case that is invisible inside a request handler.
 *
 * A state mismatch is an error rather than a null: it is a request that looks
 * like the callback and is not ours, and the difference matters.
 */
export function parseCallback(requestUrl: string, expectedState: string): CallbackResult | null {
  let url: URL
  try {
    url = new URL(requestUrl, 'http://127.0.0.1')
  } catch {
    return null
  }

  const code = url.searchParams.get('code')
  const error = url.searchParams.get('error')
  if (code === null && error === null) return null

  if (url.searchParams.get('state') !== expectedState) {
    return { error: 'That reply did not come from the sign-in this app started.' }
  }

  if (error !== null) return { error: describeAuthError(error) }
  if (code === null || code === '') return { error: 'Google sent no code back.' }
  return { code }
}

function stringField(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) return null
  const found: unknown = (value as Record<string, unknown>)[key]
  return typeof found === 'string' && found !== '' ? found : null
}

function numberField(value: unknown, key: string): number | null {
  if (typeof value !== 'object' || value === null) return null
  const found: unknown = (value as Record<string, unknown>)[key]
  return typeof found === 'number' && Number.isFinite(found) ? found : null
}

/** The email out of a userinfo response, or null if it was not in there. */
export function emailFrom(value: unknown): string | null {
  return stringField(value, 'email')
}

/**
 * A token response, turned into what gets stored — or null if it cannot be.
 *
 * A response with no refresh token is refused rather than stored, because
 * storing it would produce a connection that works for an hour and then fails
 * in a way that looks like a bug rather than a missing token.
 */
export function tokensFrom(value: unknown, email: string, now: number): GoogleTokens | null {
  const accessToken = stringField(value, 'access_token')
  const refreshToken = stringField(value, 'refresh_token')
  if (accessToken === null || refreshToken === null) return null

  const lifetime = numberField(value, 'expires_in') ?? 0
  return { accessToken, refreshToken, expiresAt: now + lifetime * 1000, email }
}

export function serializeTokens(tokens: GoogleTokens): string {
  return JSON.stringify(tokens)
}

/** The inverse, and as forgiving as config parsing: unreadable means absent. */
export function parseTokens(text: string): GoogleTokens | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }

  const accessToken = stringField(value, 'accessToken')
  const refreshToken = stringField(value, 'refreshToken')
  const email = stringField(value, 'email')
  const expiresAt = numberField(value, 'expiresAt')
  if (accessToken === null || refreshToken === null || email === null || expiresAt === null) {
    return null
  }

  return { accessToken, refreshToken, expiresAt, email }
}

/** What the browser tab says once it has done its job. */
function callbackPage(message: string): string {
  const body = `<p>${message}</p>`
  return `<!doctype html><meta charset="utf-8"><title>Bureau</title><body style="font: 16px system-ui; margin: 4rem auto; max-width: 28rem">${body}</body>`
}

function reply(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(callbackPage(message))
}

/**
 * Hold a loopback listener open until Google redirects the browser back to it.
 *
 * Loopback rather than a custom protocol handler: registering a scheme means
 * writing to the machine's registry and does not work at all until the app is
 * packaged, whereas a socket on 127.0.0.1 is the flow Google documents for
 * desktop apps and is a plain string this file can be tested against. The port
 * is whatever the OS hands out; Google ignores the port when matching a
 * loopback redirect, so `http://127.0.0.1` is what gets registered.
 */
async function awaitCode(
  state: string,
  openBrowser: (url: string) => void,
  buildUrl: (redirectUri: string) => string,
): Promise<{ readonly code: string; readonly redirectUri: string }> {
  const server = createServer()

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('The loopback listener did not get a port.'))
        return
      }
      resolve(address.port)
    })
  })

  const redirectUri = `http://127.0.0.1:${String(port)}/`

  try {
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Nothing came back from Google. Sign-in timed out.'))
      }, CONSENT_TIMEOUT_MS)

      server.on('request', (request: IncomingMessage, response: ServerResponse) => {
        const result = parseCallback(request.url ?? '/', state)
        if (result === null) {
          reply(response, 404, 'Nothing here.')
          return
        }

        clearTimeout(timer)
        if ('error' in result) {
          reply(response, 400, `${result.error} You can close this tab.`)
          reject(new Error(result.error))
          return
        }

        reply(response, 200, 'Bureau is connected. You can close this tab.')
        resolve(result.code)
      })

      openBrowser(buildUrl(redirectUri))
    })

    return { code, redirectUri }
  } finally {
    server.close()
  }
}

async function postForm(fields: Record<string, string>): Promise<unknown> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })
  if (!response.ok) {
    throw new Error(`Google refused the token request (${String(response.status)}).`)
  }
  return response.json()
}

async function fetchEmail(accessToken: string): Promise<string> {
  const response = await fetch(USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    throw new Error(`Google would not say which account this is (${String(response.status)}).`)
  }
  const email = emailFrom(await response.json())
  if (email === null) throw new Error('Google returned an account with no email address.')
  return email
}

/**
 * The whole connect flow: consent in the browser, tokens back here.
 *
 * The browser is opened by a function passed in, so that this file never has
 * to import Electron and can therefore be exercised without one.
 */
export async function authorize(
  client: GoogleClient,
  openBrowser: (url: string) => void,
): Promise<GoogleTokens> {
  const verifier = randomUrlSafe()
  const state = randomUrlSafe()
  const challenge = pkceChallenge(verifier)

  const { code, redirectUri } = await awaitCode(state, openBrowser, (uri) =>
    authorizeUrl({ clientId: client.clientId, redirectUri: uri, challenge, state }),
  )

  const fields: Record<string, string> = {
    client_id: client.clientId,
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  }
  if (client.clientSecret !== null) fields['client_secret'] = client.clientSecret

  const response = await postForm(fields)
  const accessToken = stringField(response, 'access_token')
  if (accessToken === null) throw new Error('Google returned no access token.')

  const tokens = tokensFrom(response, await fetchEmail(accessToken), Date.now())
  if (tokens === null) {
    throw new Error('Google returned no refresh token. Disconnect the app and connect again.')
  }
  return tokens
}
