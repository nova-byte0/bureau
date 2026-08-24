import { createHash, randomBytes } from 'node:crypto'
import type { CalendarEvent } from '../shared/types'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'

const AUTHORIZE_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo'

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'

export const MAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'

const SCOPES = [CALENDAR_SCOPE, MAIL_SCOPE, 'https://www.googleapis.com/auth/userinfo.email']

const CONSENT_TIMEOUT_MS = 3 * 60 * 1000

export interface GoogleClient {
  readonly clientId: string
  readonly clientSecret: string | null
}

export interface GoogleTokens {
  readonly accessToken: string
  readonly refreshToken: string
  readonly expiresAt: number
  readonly email: string
  readonly scopes: readonly string[]
}

export function hasScope(tokens: GoogleTokens, scope: string): boolean {
  return tokens.scopes.includes(scope)
}

function scopesFrom(value: unknown): readonly string[] {
  const scope = stringField(value, 'scope')
  return scope === null ? [] : scope.split(' ').filter((each) => each !== '')
}

export function randomUrlSafe(): string {
  return randomBytes(32).toString('base64url')
}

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
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')
  return url.toString()
}

export type CallbackResult = { readonly code: string } | { readonly error: string }

export function describeAuthError(code: string): string {
  if (code === 'access_denied') return 'Access was not granted.'
  if (code === 'admin_policy_enforced') return 'An account policy blocked this app.'
  return `Google refused the sign-in (${code}).`
}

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

export function emailFrom(value: unknown): string | null {
  return stringField(value, 'email')
}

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

  const stored: unknown =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)['scopes']
      : null
  const scopes = Array.isArray(stored)
    ? (stored as readonly unknown[]).filter((each): each is string => typeof each === 'string')
    : []

  return { accessToken, refreshToken, expiresAt, email, scopes }
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function callbackPage(message: string): string {
  const body = `<p>${escapeHtml(message)}</p>`
  return `<!doctype html><meta charset="utf-8"><title>Bureau</title><body style="font: 16px system-ui; margin: 4rem auto; max-width: 28rem">${body}</body>`
}

function reply(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(callbackPage(message))
}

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

const EVENTS_ENDPOINT = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

const REFRESH_SKEW_MS = 60 * 1000

export function needsRefresh(tokens: GoogleTokens, now: number): boolean {
  return tokens.expiresAt - now <= REFRESH_SKEW_MS
}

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
    scopes: granted.length > 0 ? granted : previous.scopes,
  }
}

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

  if (response.status === 400 || response.status === 401) return { expired: true }
  if (!response.ok) {
    throw new Error(`Google refused to refresh the token (${String(response.status)}).`)
  }

  const tokens = tokensAfterRefresh(previous, await response.json(), Date.now())
  if (tokens === null) throw new Error('Google returned no access token.')
  return { tokens }
}

export function dayWindow(now: Date): { readonly timeMin: string; readonly timeMax: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return { timeMin: start.toISOString(), timeMax: end.toISOString() }
}

function startOfLocalDay(dateText: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText)
  if (match === null) return null
  const [, year, month, day] = match
  if (year === undefined || month === undefined || day === undefined) return null
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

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

function declinedByYou(item: unknown): boolean {
  const attendees = field(item, 'attendees')
  if (!Array.isArray(attendees)) return false
  return (attendees as readonly unknown[]).some(
    (attendee) =>
      field(attendee, 'self') === true && stringField(attendee, 'responseStatus') === 'declined',
  )
}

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

  return events.sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
    return a.start.localeCompare(b.start) || a.title.localeCompare(b.title)
  })
}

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
