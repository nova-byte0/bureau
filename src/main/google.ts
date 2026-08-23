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
import type { CalendarEvent } from '../shared/types'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'

const AUTHORIZE_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo'

/**
 * Read the calendar, and learn which account this is.
 *
 * Read-only, and asked for once: adding a scope later means sending you
 * through consent again, so the set is decided here rather than grown. The
 * email scope exists so the app can say *which* account is connected: a
 * connection you cannot see is the same mistake as a hotkey with no button.
 */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'

/**
 * Reading mail is a *restricted* scope, a tier above the calendar's sensitive
 * one. Nothing changes while the OAuth app is in Testing; publishing it later
 * would need a paid annual security assessment that the calendar alone would
 * not. That is a decision recorded in PLAN, not an accident.
 */
export const MAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'

const SCOPES = [CALENDAR_SCOPE, MAIL_SCOPE, 'https://www.googleapis.com/auth/userinfo.email']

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
  /**
   * What consent actually granted, which is not the same as what was asked
   * for: a token issued before mail was ever requested is still a perfectly
   * good token for the calendar. Knowing the difference is what lets the app
   * say "reconnect to read mail" instead of making a call it knows will fail.
   */
  readonly scopes: readonly string[]
}

/** Was this permission actually granted? */
export function hasScope(tokens: GoogleTokens, scope: string): boolean {
  return tokens.scopes.includes(scope)
}

/** The `scope` field of a token response: space separated, or absent. */
function scopesFrom(value: unknown): readonly string[] {
  const scope = stringField(value, 'scope')
  return scope === null ? [] : scope.split(' ').filter((each) => each !== '')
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
  return {
    accessToken,
    refreshToken,
    expiresAt: now + lifetime * 1000,
    email,
    scopes: scopesFrom(value),
  }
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

  // Absent rather than required: a token stored before scopes were recorded is
  // still a working token, and throwing it away would sign you out for a
  // bookkeeping change.
  const stored: unknown =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)['scopes']
      : null
  const scopes = Array.isArray(stored)
    ? (stored as readonly unknown[]).filter((each): each is string => typeof each === 'string')
    : []

  return { accessToken, refreshToken, expiresAt, email, scopes }
}

/**
 * The five characters that would otherwise let text become markup.
 *
 * Everything on the callback page is written here except the error code, which
 * comes off the query string of a request this app did not make. The `state`
 * check runs first and is 32 random bytes, so reaching this with a chosen code
 * means already knowing the secret — but the escaping is a line and the reason
 * it is safe is three, which is the wrong ratio to argue with.
 */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** What the browser tab says once it has done its job. */
function callbackPage(message: string): string {
  const body = `<p>${escapeHtml(message)}</p>`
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

/**
 * Why Google refused, in its own words where it gave any.
 *
 * A bare "(400)" is a dead end: every interesting failure at this endpoint is
 * a 400, and which one it is decides what you do about it. `invalid_client`
 * means the OAuth client is a Web application, which must send a secret that a
 * desktop app cannot keep; `invalid_grant` means the code was already used or
 * has expired; `redirect_uri_mismatch` means the registered URI is not the
 * loopback one. Those are three different afternoons.
 *
 * The body is Google's own JSON about its own refusal — no token, no address,
 * nothing of yours — so quoting it back costs nothing and saves the guessing.
 */
export function tokenRefusal(status: number, body: string): string {
  const plain = `Google refused the token request (${String(status)}).`

  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return plain
  }
  if (typeof parsed !== 'object' || parsed === null) return plain

  const fields = parsed as Record<string, unknown>
  const code = typeof fields['error'] === 'string' ? fields['error'] : null
  const detail =
    typeof fields['error_description'] === 'string' ? fields['error_description'] : null
  if (code === null) return plain

  return detail === null
    ? `Google refused the token request (${String(status)}: ${code}).`
    : `Google refused the token request (${String(status)}: ${code} — ${detail}).`
}

async function postForm(fields: Record<string, string>): Promise<unknown> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })
  if (!response.ok) {
    throw new Error(tokenRefusal(response.status, await response.text()))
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

/* -- the calendar ---------------------------------------------------------- */

const EVENTS_ENDPOINT = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

/** Refresh a little early, so a token does not expire mid-request. */
const REFRESH_SKEW_MS = 60 * 1000

export function needsRefresh(tokens: GoogleTokens, now: number): boolean {
  return tokens.expiresAt - now <= REFRESH_SKEW_MS
}

/**
 * The tokens after a refresh, which is not simply the response.
 *
 * A refresh response carries a new access token and usually no refresh token,
 * because the old one still works. Taking the response at face value would
 * throw away the only credential that matters, so the previous one is kept
 * unless Google actually sent a replacement.
 */
export function tokensAfterRefresh(
  previous: GoogleTokens,
  response: unknown,
  now: number,
): GoogleTokens | null {
  const accessToken = stringField(response, 'access_token')
  if (accessToken === null) return null
  const lifetime = numberField(response, 'expires_in') ?? 0
  const granted = scopesFrom(response)
  return {
    accessToken,
    refreshToken: stringField(response, 'refresh_token') ?? previous.refreshToken,
    expiresAt: now + lifetime * 1000,
    email: previous.email,
    // A refresh does not re-ask for anything, so silence means unchanged.
    scopes: granted.length > 0 ? granted : previous.scopes,
  }
}

/**
 * Expired means the refresh token itself is dead and only consent will fix it.
 *
 * Worth its own outcome rather than an exception, because it is the ordinary
 * case here and not an error: an OAuth app in Testing status issues refresh
 * tokens that stop working after seven days. A network that is merely down
 * still throws, because forgetting a good token over a flaky connection would
 * mean signing in again every time the wifi drops.
 */
export type RefreshOutcome = { readonly tokens: GoogleTokens } | { readonly expired: true }

export async function refreshTokens(
  client: GoogleClient,
  previous: GoogleTokens,
): Promise<RefreshOutcome> {
  const fields: Record<string, string> = {
    client_id: client.clientId,
    refresh_token: previous.refreshToken,
    grant_type: 'refresh_token',
  }
  if (client.clientSecret !== null) fields['client_secret'] = client.clientSecret

  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })

  // Google answers a dead or revoked refresh token with 400 invalid_grant.
  if (response.status === 400 || response.status === 401) return { expired: true }
  if (!response.ok) {
    throw new Error(`Google refused to refresh the token (${String(response.status)}).`)
  }

  const tokens = tokensAfterRefresh(previous, await response.json(), Date.now())
  if (tokens === null) throw new Error('Google returned no access token.')
  return { tokens }
}

/**
 * Today, as the two instants Google wants: local midnight to local midnight.
 *
 * Both are built from the local calendar date rather than by arithmetic on a
 * timestamp, so the day is still one day long across a daylight-saving change
 * and still lands correctly on the last of the month.
 */
export function dayWindow(now: Date): { readonly timeMin: string; readonly timeMax: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return { timeMin: start.toISOString(), timeMax: end.toISOString() }
}

/**
 * Midnight of an all-day event's date, in the timezone you are standing in.
 *
 * `new Date('2026-08-21')` is midnight UTC, which for anyone west of Greenwich
 * is the evening before — an all-day event that shows up on the wrong day. The
 * parts are pulled out and handed to the local constructor instead.
 */
function startOfLocalDay(dateText: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText)
  if (match === null) return null
  const [, year, month, day] = match
  if (year === undefined || month === undefined || day === undefined) return null
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** An instant out of `{ dateTime }` or `{ date }`, whichever Google used. */
function instantFrom(value: unknown): { readonly iso: string; readonly allDay: boolean } | null {
  const dateTime = stringField(value, 'dateTime')
  if (dateTime !== null) {
    const parsed = new Date(dateTime)
    return Number.isNaN(parsed.getTime()) ? null : { iso: parsed.toISOString(), allDay: false }
  }

  const date = stringField(value, 'date')
  if (date === null) return null
  const iso = startOfLocalDay(date)
  return iso === null ? null : { iso, allDay: true }
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return null
  return (value as Record<string, unknown>)[key]
}

/** True when the entry is one you personally said no to. */
function declinedByYou(item: unknown): boolean {
  const attendees = field(item, 'attendees')
  if (!Array.isArray(attendees)) return false
  return (attendees as readonly unknown[]).some(
    (attendee) =>
      field(attendee, 'self') === true && stringField(attendee, 'responseStatus') === 'declined',
  )
}

/**
 * Google's answer, turned into the handful of events worth showing.
 *
 * Three things are dropped, each because showing it would misdescribe the day:
 * an event cancelled since it was created, one you personally declined, and one
 * whose times cannot be understood. An event with no summary is kept — it is
 * still an hour of your day — and given a name so it is not a blank row.
 */
export function parseEvents(value: unknown): readonly CalendarEvent[] {
  const items = field(value, 'items')
  if (!Array.isArray(items)) return []

  const events: CalendarEvent[] = []
  for (const item of items as readonly unknown[]) {
    const id = stringField(item, 'id')
    if (id === null) continue
    if (stringField(item, 'status') === 'cancelled') continue
    if (declinedByYou(item)) continue

    const start = instantFrom(field(item, 'start'))
    const end = instantFrom(field(item, 'end'))
    if (start === null || end === null) continue

    events.push({
      id,
      title: stringField(item, 'summary') ?? '(no title)',
      start: start.iso,
      end: end.iso,
      allDay: start.allDay,
      location: stringField(item, 'location'),
      url: stringField(item, 'htmlLink'),
    })
  }

  // All-day first, then in the order the day happens. Google sorts for us, but
  // an order the screen depends on is not something to take on trust.
  return events.sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
    return a.start.localeCompare(b.start) || a.title.localeCompare(b.title)
  })
}

/**
 * Ask for one day of the primary calendar.
 *
 * `singleEvents` expands a recurring event into the occurrence that falls
 * today; without it a weekly standup arrives as a rule rather than a meeting.
 */
export async function fetchEvents(
  accessToken: string,
  day: { readonly timeMin: string; readonly timeMax: string },
): Promise<readonly CalendarEvent[]> {
  const url = new URL(EVENTS_ENDPOINT)
  url.searchParams.set('timeMin', day.timeMin)
  url.searchParams.set('timeMax', day.timeMax)
  url.searchParams.set('singleEvents', 'true')
  url.searchParams.set('orderBy', 'startTime')
  url.searchParams.set('maxResults', '50')

  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!response.ok) {
    throw new Error(`Google would not hand over the calendar (${String(response.status)}).`)
  }
  return parseEvents(await response.json())
}
