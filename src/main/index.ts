import {
  BrowserWindow,
  app,
  clipboard,
  dialog,
  ipcMain,
  net,
  protocol,
  safeStorage,
  session,
  shell,
} from 'electron'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FSWatcher } from 'chokidar'
import type {
  AppConfig,
  AppPaths,
  CalendarEvent,
  GoogleStatus,
  MailConversation,
  MailInbox,
  MailThread,
  Theme,
  SearchResult,
  TodayEvents,
  TodayTask,
  TagCount,
  VaultChange,
  VaultGraph,
  VaultNote,
  VaultSnapshot,
  VaultTally,
  Flag,
} from '../shared/types'
import type { GoogleTokens } from './google'
import { fetchThread, fetchWaiting } from './gmail'
import {
  MAIL_SCOPE,
  authorize,
  dayWindow,
  fetchEvents,
  hasScope,
  needsRefresh,
  parseTokens,
  refreshTokens,
  serializeTokens,
} from './google'
import { backlinksTo, buildGraph, buildLinkTargets, unresolvedTargets } from './links'
import { tally } from './tally'
import type { SeenAtGoogle, SeenFetch } from './flags'
import { NOTHING_SEEN, flags, fresh } from './flags'
import {
  DAILY_TASK_DAYS,
  noteParents,
  openTaskLines,
  previousDaily,
  notesClaiming,
  notesWithTag,
  recentDailyTasks,
  search,
  tagIndex,
} from './search'
import {
  ATTACHMENT_SCHEME,
  attachmentUrlPath,
  gmailThreadKey,
  googleEventKey,
  isoDate,
  vaultRelativeHref,
} from '../shared/types'
import { DEFAULT_CONFIG, configFile, loadConfig, saveConfig, withGoogleClient } from './config'
import type { IndexedNote } from './vault'
import {
  buildIndex,
  attachedNoteBaseName,
  attachmentLink,
  attachmentMarkdown,
  eventNoteText,
  replySection,
  threadNoteText,
  withFrontmatterKey,
  withReplySection,
  createNote,
  ensureVault,
  indexNote,
  indexToVaultNotes,
  isInsideVault,
  isOwnEcho,
  openDailyNote,
  storeAttachment,
  readNote,
  renameNote,
  watchVault,
  writeNote,
} from './vault'

/** Set by electron-vite in development, absent in a built app. */
const devRendererUrl = process.env['ELECTRON_RENDERER_URL']
const isDev = devRendererUrl !== undefined

/**
 * The window renders your notes, so it gets no network and no inline scripts.
 * Two relaxations, both deliberate:
 *   - style-src allows inline because CodeMirror injects its theme as <style>.
 *   - development additionally allows inline script and a websocket, because
 *     React Refresh writes a preamble and Vite talks over ws for hot reload.
 *     Neither is present in a built app.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  isDev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // The vault's own pictures, and nothing else off the disk. See
  // ATTACHMENT_SCHEME: `file:` here would be every file on the machine.
  `img-src 'self' data: ${ATTACHMENT_SCHEME}:`,
  "font-src 'self' data:",
  isDev ? "connect-src 'self' ws:" : "connect-src 'self'",
].join('; ')

let mainWindow: BrowserWindow | null = null
let currentConfig: AppConfig | null = null
/**
 * The index. Derived from files that are already on disk, so it is never
 * written down: delete it and you lose the seconds it takes to rebuild.
 */
let noteIndex = new Map<string, IndexedNote>()
let watcher: FSWatcher | null = null
let settingsFile = ''
let tokenFile = ''
let pendingSave: NodeJS.Timeout | null = null
/**
 * The Google tokens, once they have been decrypted. Held in memory like the
 * index, and equally derived from something on disk — except that this one is
 * the only copy, so it is written the moment it changes rather than debounced.
 */
let googleTokens: GoogleTokens | null = null
/** Why the last attempt to connect failed, for the window to show. */
let googleError: string | null = null

function applyContentSecurityPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [contentSecurityPolicy],
      },
    })
  })
}

/**
 * Serve the vault's own files to the window, and nothing else.
 *
 * Registered as a scheme rather than allowing `file:` because the two are not
 * the same size of permission: this answers for exactly the files under the
 * vault, and `file:` would answer for the whole disk. Every request is turned
 * back into a vault-relative path, joined to the vault, and checked with the
 * same `isInsideVault` every other path in this app goes through.
 *
 * `net.fetch` on a `file://` URL does the reading, which is worth the
 * indirection: it works out the content type, handles a range request, and
 * streams rather than holding a video in memory to answer for it.
 */
function serveVaultFiles(): void {
  protocol.handle(ATTACHMENT_SCHEME, async (request) => {
    const wanted = attachmentUrlPath(request.url)
    const vaultPath = currentConfig?.vaultPath
    if (wanted === null || vaultPath === undefined || vaultPath === null) {
      return new Response(null, { status: 404 })
    }

    const full = join(vaultPath, ...wanted.split('/'))
    if (!isInsideVault(vaultPath, full)) return new Response(null, { status: 404 })

    try {
      return await net.fetch(pathToFileURL(full).toString())
    } catch {
      // A picture that is not there is a broken image, not a broken app.
      return new Response(null, { status: 404 })
    }
  })
}

/**
 * Put a file in the vault and say how the note should refer to it.
 *
 * Both ways in end here — a paste or a drop that hands over bytes, and a
 * picker that goes and gets them — because what happens to the file afterwards
 * is the same either way and should not be written down twice.
 */
async function attach(
  noteRelativePath: string,
  offeredName: string,
  bytes: Uint8Array,
): Promise<string | null> {
  const vaultPath = currentConfig?.vaultPath
  if (vaultPath === undefined || vaultPath === null) return null

  const stored = await storeAttachment(vaultPath, offeredName, bytes, new Date())
  if (stored === null) return null

  // The name comes back off the stored path rather than out of what was
  // offered: main may have changed it, and the markdown has to say what the
  // file is actually called.
  const name = stored.split('/').pop() ?? stored
  return attachmentMarkdown(name, attachmentLink(noteRelativePath, stored))
}

function protocolOf(url: string): string | null {
  try {
    return new URL(url).protocol
  } catch {
    return null
  }
}

/** Links go to the OS browser. Nothing opens inside the app window. */
async function openExternally(url: string): Promise<void> {
  const protocol = protocolOf(url)
  if (protocol === 'http:' || protocol === 'https:') {
    await shell.openExternal(url)
  }
}

/** In development the renderer is served over http; in a built app it is a file. */
function isOwnPage(url: string): boolean {
  if (devRendererUrl === undefined) return protocolOf(url) === 'file:'
  try {
    return new URL(url).origin === new URL(devRendererUrl).origin
  } catch {
    return false
  }
}

function scheduleConfigSave(): void {
  if (pendingSave !== null) clearTimeout(pendingSave)
  pendingSave = setTimeout(() => {
    pendingSave = null
    if (currentConfig !== null) void saveConfig(settingsFile, currentConfig)
  }, 500)
}

/** Write anything still pending before the process goes away. */
async function flushConfigSave(): Promise<void> {
  if (pendingSave !== null) {
    clearTimeout(pendingSave)
    pendingSave = null
  }
  if (currentConfig !== null) await saveConfig(settingsFile, currentConfig)
}

function rememberBounds(window: BrowserWindow): void {
  if (currentConfig === null || window.isDestroyed()) return
  const { width, height, x, y } = window.getNormalBounds()
  currentConfig = { ...currentConfig, windowBounds: { width, height, x, y } }
  scheduleConfigSave()
}

/**
 * The window has no title bar of its own. The app bar is the title bar.
 *
 * `titleBarStyle: 'hidden'` with an overlay keeps the real system buttons —
 * drawn by Windows, in the right place, with snap layouts on hover and every
 * behaviour people expect — while the app's own chrome runs underneath them.
 * Drawing our own minimize and maximize would mean reimplementing all of that
 * badly.
 *
 * These three colours are the one place the palette is repeated outside the
 * stylesheet, because Windows needs them before a single line of CSS has
 * loaded. styles.css says so next to the tokens they mirror.
 */
const CHROME: Readonly<Record<Theme, { bar: string; symbol: string; ground: string }>> = {
  dark: {
    /** --ground: the buttons sit over the top of the canvas, not over the wood. */
    bar: '#1c1815',
    /** --ink */
    symbol: '#e8dfd2',
    /** --ground, so opening the app does not flash a different dark. */
    ground: '#1c1815',
  },
  light: {
    /** --ground, by daylight. */
    bar: '#efeae1',
    /** --ink */
    symbol: '#362f28',
    ground: '#efeae1',
  },
}

/** Matches the height the app bar comes out at. */
const CHROME_HEIGHT = 40

/**
 * Repaint the system's own buttons when the theme changes.
 *
 * Windows drew them before any CSS existed and will not repaint them because
 * a stylesheet changed its mind, so the one place the palette is duplicated is
 * also the one place that has to be told.
 */
function applyChrome(window: BrowserWindow, theme: Theme): void {
  const chrome = CHROME[theme]
  window.setTitleBarOverlay({
    color: chrome.bar,
    symbolColor: chrome.symbol,
    height: CHROME_HEIGHT,
  })
  window.setBackgroundColor(chrome.ground)
}

/**
 * The mark, for the taskbar and alt-tab — the two places the window's own
 * chrome no longer shows it.
 *
 * Generated from the SVG by `npm run icon`. Missing is not fatal: a default
 * icon is a blemish, and refusing to open the window over one would be worse.
 */
function windowIcon(): string | undefined {
  const file = join(app.getAppPath(), 'resources', 'bureau-icon.ico')
  return existsSync(file) ? file : undefined
}

async function createWindow(config: AppConfig): Promise<void> {
  const { width, height, x, y } = config.windowBounds
  const placement = x !== null && y !== null ? { x, y } : {}

  const window = new BrowserWindow({
    width,
    height,
    ...placement,
    minWidth: 520,
    minHeight: 400,
    title: 'Bureau',
    icon: windowIcon(),
    // Matches the renderer's background so there is no flash of the wrong
    // colour on open — which is why the theme has to be known this early.
    backgroundColor: CHROME[config.theme].ground,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: CHROME[config.theme].bar,
      symbolColor: CHROME[config.theme].symbol,
      height: CHROME_HEIGHT,
    },
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow = window
  window.on('closed', () => {
    mainWindow = null
  })

  window.once('ready-to-show', () => {
    window.show()
  })
  window.on('resize', () => {
    rememberBounds(window)
  })
  window.on('move', () => {
    rememberBounds(window)
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    void openExternally(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (isOwnPage(url)) return
    event.preventDefault()
    void openExternally(url)
  })

  if (devRendererUrl !== undefined) {
    await window.loadURL(devRendererUrl)
  } else {
    await window.loadFile(fileURLToPath(new URL('../renderer/index.html', import.meta.url)))
  }
}

/** How long the quit waits for the window to write out what it is holding. */
const FLUSH_TIMEOUT_MS = 2000

/**
 * Recomputed on every change rather than kept in step by hand. It is one pass
 * over an index that is already in memory, and a stale link map would send you
 * to the wrong note.
 */
function vaultSnapshot(): VaultSnapshot {
  return {
    notes: indexToVaultNotes(noteIndex),
    linkTargets: buildLinkTargets(noteIndex),
    parents: noteParents(noteIndex),
  }
}

function notifyVaultChanged(touched: readonly string[], removed: readonly string[]): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return
  const change: VaultChange = { ...vaultSnapshot(), touched, removed }
  mainWindow.webContents.send('vault:changed', change)
}

async function handleUpsert(notePath: string, mtimeMs: number | null): Promise<void> {
  const vaultPath = currentConfig?.vaultPath
  if (vaultPath === undefined || vaultPath === null) return
  // Our own save, coming back at us. Re-parsing here would fight the cursor.
  if (mtimeMs !== null && isOwnEcho(notePath, mtimeMs)) return

  const updated = await indexNote(vaultPath, notePath)
  if (updated === null) return
  noteIndex.set(notePath, updated)
  notifyVaultChanged([notePath], [])
}

function handleRemove(notePath: string): void {
  if (!noteIndex.delete(notePath)) return
  notifyVaultChanged([], [notePath])
}

async function startWatching(vaultPath: string): Promise<void> {
  await watcher?.close()
  watcher = watchVault(vaultPath, {
    upsert: (notePath, mtimeMs) => {
      void handleUpsert(notePath, mtimeMs)
    },
    remove: handleRemove,
  })
}

/**
 * Ask the window to write out anything it is still holding, and wait.
 *
 * Editing is debounced, so quitting a moment after a keystroke would otherwise
 * drop it. The timeout is there because a window that has stopped answering
 * must not be able to prevent the app closing.
 */
async function askWindowToFlush(): Promise<void> {
  const window = mainWindow
  if (window === null || window.isDestroyed()) return

  await new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      ipcMain.removeListener('notes:flushed', finish)
      resolve()
    }
    const timer = setTimeout(finish, FLUSH_TIMEOUT_MS)
    ipcMain.once('notes:flushed', finish)
    window.webContents.send('notes:flush')
  })
}

/** The folder offered on first run. A suggestion, never an empty picker. */
function suggestedVaultPath(): string {
  return join(app.getPath('documents'), 'Bureau')
}

/**
 * Point the app at a vault and write that down immediately.
 *
 * Choosing a vault is a deliberate act, so it does not wait for the debounce
 * that window bounds use. If the app died in the next second you would still
 * come back to the folder you picked.
 */
async function setVaultPath(vaultPath: string): Promise<AppConfig> {
  await ensureVault(vaultPath)
  currentConfig = { ...(currentConfig ?? DEFAULT_CONFIG), vaultPath }
  await saveConfig(settingsFile, currentConfig)
  noteIndex = await buildIndex(vaultPath)
  await startWatching(vaultPath)
  return currentConfig
}

/**
 * The tokens on disk, encrypted with the key Windows keeps for this user.
 *
 * safeStorage is DPAPI here: the bytes are useless on another machine and to
 * another account, and nothing readable is written. ARCHITECTURE says
 * credentials go to the OS keychain and never a file; this is the honest
 * version of that on Windows without a native dependency, and the doc has been
 * amended to say so rather than left saying something untrue.
 */
async function loadTokens(): Promise<GoogleTokens | null> {
  if (!safeStorage.isEncryptionAvailable()) return null
  let encrypted: Buffer
  try {
    encrypted = await readFile(tokenFile)
  } catch {
    return null
  }

  try {
    return parseTokens(safeStorage.decryptString(encrypted))
  } catch {
    // Written by another machine, another account, or a different Electron.
    // Unreadable means signed out, never a crash on startup.
    return null
  }
}

async function storeTokens(tokens: GoogleTokens): Promise<void> {
  const encrypted = safeStorage.encryptString(serializeTokens(tokens))
  const temporary = `${tokenFile}.tmp`
  await writeFile(temporary, encrypted)
  await rename(temporary, tokenFile)
}

async function forgetTokens(): Promise<void> {
  googleTokens = null
  await rm(tokenFile, { force: true })
}

/**
 * Look at the config file again before answering anything about Google.
 *
 * The client id is typed in by hand, which means it can be typed in while the
 * app is running — and the copy in memory, which is what gets written on quit,
 * would not know. Cheap: one small file, read when the window asks about the
 * connection, which is twice a session.
 */
async function rereadGoogleClient(): Promise<void> {
  // A change made in the window and not yet on disk is newer than the file,
  // so it is written before the file is read. Without this the read wins and
  // the change is destroyed: typing a client id into Settings asks for the
  // status immediately afterwards, that lands here inside the 500ms save
  // debounce, and the id goes back to the null still sitting in the file —
  // which the debounced save then makes permanent. A hand edit is still
  // honoured, because nothing is flushed when nothing is pending.
  if (pendingSave !== null) await flushConfigSave()
  const base = currentConfig ?? DEFAULT_CONFIG
  currentConfig = withGoogleClient(base, await loadConfig(settingsFile))
}

function googleStatus(): GoogleStatus {
  if (googleTokens !== null) return { state: 'connected', email: googleTokens.email }

  const clientId = currentConfig?.googleClientId ?? null
  if (clientId === null) return { state: 'unconfigured', configFile: settingsFile }

  return googleError === null
    ? { state: 'disconnected' }
    : { state: 'disconnected', error: googleError }
}

/**
 * Sign in, and report how it went rather than throwing across the bridge.
 *
 * Read-only: the scopes ask to read a calendar and nothing else, so the worst
 * this can do is show you something out of date.
 */
async function connectGoogle(): Promise<GoogleStatus> {
  const clientId = currentConfig?.googleClientId ?? null
  if (clientId === null) return googleStatus()

  googleError = null
  try {
    const tokens = await authorize(
      { clientId, clientSecret: currentConfig?.googleClientSecret ?? null },
      (url) => {
        void shell.openExternal(url)
      },
    )
    await storeTokens(tokens)
    googleTokens = tokens
  } catch (error) {
    googleError = error instanceof Error ? error.message : 'Sign-in failed.'
  }
  return googleStatus()
}

/**
 * A live access token, or the reason there is not one.
 *
 * Two features want this now, and the seven-day expiry has to be handled the
 * same way for both: when the refresh token itself is dead, forgetting it is
 * the honest state, because the window should offer a Connect button rather
 * than name an account that cannot fetch anything.
 */
async function liveAccessToken(): Promise<{ token: string } | { problem: string }> {
  const clientId = currentConfig?.googleClientId ?? null
  if (clientId === null) return { problem: 'No Google client id yet.' }
  if (googleTokens === null) return { problem: 'No Google account is connected.' }
  if (!needsRefresh(googleTokens, Date.now())) return { token: googleTokens.accessToken }

  const client = { clientId, clientSecret: currentConfig?.googleClientSecret ?? null }
  const outcome = await refreshTokens(client, googleTokens)
  if ('expired' in outcome) {
    await forgetTokens()
    googleError = 'Google needs you to sign in again.'
    return { problem: googleError }
  }
  googleTokens = outcome.tokens
  await storeTokens(outcome.tokens)
  return { token: outcome.tokens.accessToken }
}

/**
 * The last answer Google gave, held in memory and nowhere else.
 *
 * This is a deliberate amendment to "fetched now and kept nowhere", which is
 * what the two functions below used to say, and the reason that sentence was
 * there is the reason this has a timestamp on it: a view of somebody else's
 * data must fail as "shows nothing" rather than as "shows something that
 * stopped being true on Tuesday".
 *
 * What changed is that the observations need facts the vault does not contain,
 * and asking Google every time the vault changes would be a fetch per
 * keystroke. So the last answer is kept, and three things bound it:
 *
 * It is never drawn. Today and Mail still fetch for themselves; this copy is
 * read only by `flags`, which is one sentence in a panel rather than a screen
 * claiming to be current.
 *
 * It expires. Past `SEEN_FRESH_MS` it is treated as absent and the rules that
 * depend on it go quiet, which is the honest answer rather than a stale one.
 *
 * It dies with the connection. Signing out or an error clears it, so no
 * observation can talk about a mailbox this app can no longer read.
 *
 * Memory only. Nothing here is written to disk, and quitting forgets it.
 */
let seenThreads: SeenFetch<readonly MailThread[]> | null = null
let seenEvents: SeenFetch<readonly CalendarEvent[]> | null = null

/** What the rules are allowed to see, which is nothing once it has gone stale. */
function seenAtGoogle(now: number): SeenAtGoogle {
  return {
    threads: fresh(seenThreads, now, NOTHING_SEEN.threads),
    events: fresh(seenEvents, now, NOTHING_SEEN.events),
  }
}

/** Forget what Google said. Called when it stops being ours to know. */
function forgetSeen(): void {
  seenThreads = null
  seenEvents = null
}

/**
 * Today's events, fetched now and kept only for the observations.
 *
 * The window is still drawn from the answer to this call and not from the
 * copy: what Today shows you is always what was just fetched.
 */
async function todayEvents(): Promise<TodayEvents> {
  try {
    const access = await liveAccessToken()
    if ('problem' in access) return { state: 'error', message: access.problem }
    const events = await fetchEvents(access.token, dayWindow(new Date()))
    seenEvents = { what: events, at: Date.now() }
    return { state: 'events', events }
  } catch (error) {
    // A failed fetch is not evidence that yesterday's answer still holds.
    seenEvents = null
    return {
      state: 'error',
      message: error instanceof Error ? error.message : 'Could not reach Google.',
    }
  }
}

/**
 * The mail waiting on a reply. Read-only, fetched now, and kept only for the
 * observations — see the note on `seenThreads` above for what bounds that.
 *
 * Consent for mail is checked before the call rather than after it fails: a
 * token issued before this feature existed is a perfectly good token for the
 * calendar, and telling you to reconnect is a better answer than a 403.
 */
async function waitingMail(): Promise<MailInbox> {
  if (googleTokens !== null && !hasScope(googleTokens, MAIL_SCOPE)) {
    // No consent for mail is not a temporary failure, so nothing kept from
    // before it was withdrawn may go on speaking.
    seenThreads = null
    return { state: 'unauthorised' }
  }
  try {
    const access = await liveAccessToken()
    if ('problem' in access) return { state: 'error', message: access.problem }
    const email = googleTokens?.email ?? ''
    const threads = await fetchWaiting(access.token, email)
    seenThreads = { what: threads, at: Date.now() }
    return { state: 'threads', threads }
  } catch (error) {
    seenThreads = null
    return {
      state: 'error',
      message: error instanceof Error ? error.message : 'Could not reach Google.',
    }
  }
}

/**
 * One thread, opened for reading.
 *
 * The same consent check as the list and for the same reason: a token issued
 * before mail existed is a perfectly good token for the calendar, and being
 * told to reconnect is a better answer than a 403.
 */
async function readMailThread(threadId: string): Promise<MailConversation> {
  if (googleTokens !== null && !hasScope(googleTokens, MAIL_SCOPE)) {
    return { state: 'unauthorised' }
  }
  try {
    const access = await liveAccessToken()
    if ('problem' in access) return { state: 'error', message: access.problem }
    const email = googleTokens?.email ?? ''
    return { state: 'thread', thread: await fetchThread(access.token, threadId, email) }
  } catch (error) {
    return {
      state: 'error',
      message: error instanceof Error ? error.message : 'Could not reach Google.',
    }
  }
}

/**
 * An event as the window sent it back, checked before anything is done with it.
 *
 * Main does not keep the events it fetched — nothing is cached — so the window
 * has to hand one back to ask for its note. That makes it input, and input
 * from the window is checked here like everything else that crosses the
 * bridge, even though the window is our own code.
 */
function eventFromWindow(value: unknown): CalendarEvent | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>

  const id = record['id']
  const title = record['title']
  const start = record['start']
  const end = record['end']
  const allDay = record['allDay']
  if (typeof id !== 'string' || id === '') return null
  if (typeof title !== 'string' || title === '') return null
  if (typeof start !== 'string' || typeof end !== 'string') return null
  if (typeof allDay !== 'boolean') return null

  return { id, title, start, end, allDay, location: null, url: null }
}

function asVaultNote(indexed: IndexedNote): VaultNote {
  return { path: indexed.path, relativePath: indexed.relativePath, title: indexed.parsed.title }
}

/**
 * The note about a thing outside the vault: the one that claims it, or a new one.
 *
 * The whole of the join, for a meeting and for a mail thread alike. Nothing
 * out there is touched and nothing already written is rewritten: a note that
 * says it is about this thing is opened exactly as it stands, and if there is
 * none, one is written — once. Your notes are where the writing lives.
 *
 * `notesClaiming` already collapsed the reading half of this. The five things
 * that differ between a meeting and a thread are the arguments; everything
 * below them was the same thirty-five lines twice.
 */
async function openNoteClaiming(claim: {
  /** The frontmatter key that records the claim: `event` or `message`. */
  readonly field: string
  readonly key: string
  /** What the note is called after, and the day it is filed under. */
  readonly title: string
  readonly when: Date
  /** The whole note, written once and never touched again. */
  readonly text: string
}): Promise<VaultNote | null> {
  const vaultPath = currentConfig?.vaultPath
  if (vaultPath === undefined || vaultPath === null) return null

  const claimed = notesClaiming(noteIndex, claim.field)[claim.key]
  if (claimed !== undefined) {
    const already = noteIndex.get(claimed)
    if (already !== undefined) return asVaultNote(already)
  }

  const day = Number.isNaN(claim.when.getTime()) ? isoDate(new Date()) : isoDate(claim.when)
  const baseName = attachedNoteBaseName(claim.title, day)
  if (baseName === null) return null

  const created = await createNote(vaultPath, baseName)
  if (created === null) return null

  try {
    await writeNote(created, claim.text)
  } catch {
    // The file exists but is empty. Leaving it is better than deleting a file
    // the user can already see, and opening it still puts them somewhere to
    // write.
    return null
  }

  // We wrote it, so the watcher will ignore its own echo and never index it.
  const indexed = await indexNote(vaultPath, created)
  if (indexed === null) return null
  noteIndex.set(created, indexed)
  notifyVaultChanged([created], [])

  return asVaultNote(indexed)
}

/**
 * The note about an event.
 *
 * The calendar never touches your notes: this is the only thing a meeting can
 * cause to be written, and it happens because you clicked it.
 */
async function openEventNote(event: CalendarEvent): Promise<VaultNote | null> {
  const key = googleEventKey(event.id)
  return openNoteClaiming({
    field: 'event',
    key,
    title: event.title,
    when: new Date(event.start),
    text: eventNoteText(event, key),
  })
}

/**
 * A thread as the window sent it back, checked before anything is done with it.
 *
 * Nothing about the mailbox is kept here — the threads were fetched and handed
 * over — so the window has to give one back to ask for its note. That makes it
 * input, and input from the window is checked here like everything else that
 * crosses the bridge, our own code or not.
 */
function threadFromWindow(value: unknown): MailThread | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>

  const id = record['id']
  const subject = record['subject']
  const at = record['at']
  const fromAddress = record['fromAddress']
  if (typeof id !== 'string' || id === '') return null
  if (typeof subject !== 'string' || subject === '') return null
  if (typeof at !== 'string') return null

  return {
    id,
    subject,
    from: '',
    fromAddress: typeof fromAddress === 'string' ? fromAddress : '',
    snippet: '',
    at,
    unread: false,
    messageCount: 0,
  }
}

/**
 * The note about a mail thread.
 *
 * Mail is read-only here in both directions: Google cannot change your notes,
 * and Bureau cannot change your mail. All that is written is this note.
 */
async function openThreadNote(thread: MailThread): Promise<VaultNote | null> {
  const key = gmailThreadKey(thread.id)
  return openNoteClaiming({
    field: 'message',
    key,
    title: thread.subject,
    when: new Date(thread.at),
    text: threadNoteText(thread, key),
  })
}

/**
 * How much of somebody else's message Bureau will write into your vault.
 *
 * A quote is for remembering what you are answering, not for keeping a copy of
 * the mailbox. Past this, the thread is still at Google and the ↗ is there.
 */
const MAX_QUOTE = 4_000

/**
 * The note about a thread, with somewhere to write the reply in it.
 *
 * A draft and nothing more. There is no scope here that could send it, and
 * there deliberately never will be: Google grants no way to manage drafts
 * without also granting send, so asking for one would hand this app a
 * capability it has promised not to have. The draft is a file of yours; you
 * send it yourself.
 */
async function openThreadDraft(thread: MailThread, quote: string): Promise<VaultNote | null> {
  const note = await openThreadNote(thread)
  if (note === null) return null

  const existing = await readNote(note.path)
  if (existing === null) return note

  const withDraft = withReplySection(
    existing,
    replySection(thread.fromAddress, quote.slice(0, MAX_QUOTE)),
  )
  // Already had one. Nothing to write, and rewriting the file would move its
  // modified time for no change at all.
  if (withDraft === existing) return note

  try {
    await writeNote(note.path, withDraft)
  } catch {
    // The note exists and opens; it simply has nowhere to write the reply yet.
    return note
  }

  const vaultPath = currentConfig?.vaultPath
  if (vaultPath === undefined || vaultPath === null) return note

  // We wrote it, so the watcher will ignore its own echo and never index it.
  const indexed = await indexNote(vaultPath, note.path)
  if (indexed === null) return note
  noteIndex.set(note.path, indexed)
  notifyVaultChanged([note.path], [])

  return asVaultNote(indexed)
}

/**
 * A settings change from the window, field by field.
 *
 * Named rather than merged, so the window can change what a settings screen is
 * for and nothing else — it cannot reach the vault path, the window bounds, or
 * anything else that happens to live in the same file. Adding a setting means
 * adding a case here, which is the point: the list is the permission.
 */
function settingsFromWindow(value: unknown, current: AppConfig): AppConfig {
  if (typeof value !== 'object' || value === null) return current
  const patch = value as Record<string, unknown>
  let next = current

  if (patch['theme'] === 'light' || patch['theme'] === 'dark') {
    next = { ...next, theme: patch['theme'] }
  }

  const hotkeys = patch['hotkeys']
  if (typeof hotkeys === 'object' && hotkeys !== null && !Array.isArray(hotkeys)) {
    const kept: Record<string, string> = {}
    for (const [id, written] of Object.entries(hotkeys as Record<string, unknown>)) {
      if (typeof written === 'string' && written.trim() !== '') kept[id] = written.trim()
    }
    next = { ...next, hotkeys: kept }
  }

  // Null is a real value here — it is how you take the client id back out
  // again. The client secret is deliberately not in this list: a desktop app
  // cannot keep one, `ARCHITECTURE.md` says why, and a field on a settings
  // screen is how something stops being treated as public.
  if ('googleClientId' in patch) {
    const written = patch['googleClientId']
    if (written === null) next = { ...next, googleClientId: null }
    else if (typeof written === 'string') {
      next = { ...next, googleClientId: written.trim() === '' ? null : written.trim() }
    }
  }

  return next
}

function registerHandlers(): void {
  /* -- settings, in one small JSON file ------------------------------------ */

  ipcMain.handle('config:get', (): AppConfig => currentConfig ?? DEFAULT_CONFIG)

  /**
   * Everything a settings screen may change, in one channel.
   *
   * The window is our own code, but it is still the untrusted side of the
   * bridge, so anything that arrives here is checked before it is stored.
   *
   * The config goes back so the window never has to guess what was accepted:
   * what it gets is what is now true, including the fields it did not send and
   * the ones that were refused.
   */
  ipcMain.handle('config:save-settings', (_event, patch: unknown): AppConfig => {
    const before = currentConfig ?? DEFAULT_CONFIG
    currentConfig = settingsFromWindow(patch, before)
    if (mainWindow !== null && currentConfig.theme !== before.theme) {
      applyChrome(mainWindow, currentConfig.theme)
    }
    scheduleConfigSave()
    return currentConfig
  })

  ipcMain.handle('config:set-sidebar', (_event, visible: unknown): void => {
    if (typeof visible !== 'boolean') return
    currentConfig = { ...(currentConfig ?? DEFAULT_CONFIG), sidebarVisible: visible }
    scheduleConfigSave()
  })

  ipcMain.handle('config:set-backlinks', (_event, visible: unknown): void => {
    if (typeof visible !== 'boolean') return
    currentConfig = { ...(currentConfig ?? DEFAULT_CONFIG), backlinksVisible: visible }
    scheduleConfigSave()
  })

  /* -- the vault, and what is read out of the index ------------------------ */

  ipcMain.handle('vault:suggested', (): string => suggestedVaultPath())

  ipcMain.handle('vault:accept-suggested', (): Promise<AppConfig> =>
    setVaultPath(suggestedVaultPath()),
  )

  ipcMain.handle('vault:choose', async (): Promise<AppConfig> => {
    const current = currentConfig ?? DEFAULT_CONFIG
    if (mainWindow === null) return current

    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a folder for your notes',
      defaultPath: current.vaultPath ?? suggestedVaultPath(),
      buttonLabel: 'Use this folder',
      properties: ['openDirectory', 'createDirectory'],
    })

    const chosen = result.filePaths[0]
    if (result.canceled || chosen === undefined) return current
    return setVaultPath(chosen)
  })

  ipcMain.handle('vault:snapshot', (): VaultSnapshot => vaultSnapshot())

  ipcMain.handle('vault:search', (_event, query: unknown): readonly SearchResult[] => {
    if (typeof query !== 'string') return []
    return search(noteIndex, query)
  })

  ipcMain.handle('vault:tags', (): readonly TagCount[] => tagIndex(noteIndex))

  ipcMain.handle('vault:tagged', (_event, tag: unknown): readonly VaultNote[] => {
    if (typeof tag !== 'string') return []
    return notesWithTag(noteIndex, tag).map((note) => ({
      path: note.path,
      relativePath: note.relativePath,
      title: note.parsed.title,
    }))
  })

  ipcMain.handle('vault:unwritten', (): readonly string[] =>
    unresolvedTargets(noteIndex, buildLinkTargets(noteIndex)),
  )

  ipcMain.handle('vault:graph', (): VaultGraph =>
    buildGraph(noteIndex, buildLinkTargets(noteIndex)),
  )

  /**
   * The first thing in the app with an opinion.
   *
   * Counted from the index like the tally, plus whatever Google last said —
   * held in memory only, expired after twelve hours, and empty if it has not
   * been asked. Nothing is stored, nothing is written, nothing leaves the
   * machine, and a rule with no data says nothing rather than guessing.
   */
  ipcMain.handle('vault:flags', (): readonly Flag[] => {
    const now = new Date()
    return flags(
      noteIndex,
      buildLinkTargets(noteIndex),
      isoDate(now),
      seenAtGoogle(now.getTime()),
      now,
    )
  })

  // Counted from the index on the spot and never stored. The one caller is the
  // colophon, which is reached by typing its name into the palette and no
  // other way. Cheap: the index already holds every note's text.
  ipcMain.handle('vault:tally', (): VaultTally => tally(noteIndex, buildLinkTargets(noteIndex)))

  /**
   * Your own tasks, from your own notes, with no network involved.
   *
   * Separate from the events on purpose: Google being unreachable must not
   * take the rest of the day off the screen. One half can fail while the other
   * still shows.
   */
  ipcMain.handle('vault:today-tasks', (): readonly TodayTask[] => {
    const now = new Date()
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (DAILY_TASK_DAYS - 1))
    return recentDailyTasks(noteIndex, isoDate(from), isoDate(now))
  })

  ipcMain.handle('vault:event-notes', (): Readonly<Record<string, string>> =>
    notesClaiming(noteIndex, 'event'),
  )

  ipcMain.handle('vault:thread-notes', (): Readonly<Record<string, string>> =>
    notesClaiming(noteIndex, 'message'),
  )

  /* -- one note at a time, every path checked against the vault ------------ */

  ipcMain.handle('note:read', async (_event, notePath: unknown): Promise<string | null> => {
    if (typeof notePath !== 'string') return null
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return null
    if (!isInsideVault(vaultPath, notePath)) return null
    return readNote(notePath)
  })

  /**
   * When a note was last written, straight off the filesystem.
   *
   * Not held in the index: the index is about what notes say, and this is a
   * fact about the file that changes every time it is saved. Reading it costs
   * one stat, when a note is opened.
   */
  ipcMain.handle('note:edited-at', async (_event, notePath: unknown): Promise<number | null> => {
    if (typeof notePath !== 'string') return null
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return null
    if (!isInsideVault(vaultPath, notePath)) return null
    try {
      return (await stat(notePath)).mtimeMs
    } catch {
      return null
    }
  })

  ipcMain.handle(
    'note:write',
    async (_event, notePath: unknown, text: unknown): Promise<boolean> => {
      if (typeof notePath !== 'string' || typeof text !== 'string') return false
      const vaultPath = currentConfig?.vaultPath
      if (vaultPath === undefined || vaultPath === null) return false
      // Two locks on the same door: inside the vault, and a markdown file.
      if (!isInsideVault(vaultPath, notePath)) return false
      if (!notePath.toLowerCase().endsWith('.md')) return false
      try {
        await writeNote(notePath, text)
        // Re-read what was just written rather than parsing the text we sent:
        // the file on disk is the truth, even one second after we wrote it.
        const updated = await indexNote(vaultPath, notePath)
        if (updated !== null) noteIndex.set(notePath, updated)
        return true
      } catch {
        // A disk that is full or a file that has gone read-only is reported
        // back to the window, never thrown across the bridge.
        return false
      }
    },
  )

  ipcMain.handle('note:create', async (_event, title: unknown): Promise<VaultNote | null> => {
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return null

    // A name only arrives when following a link to a note nobody has written.
    const wanted = typeof title === 'string' && title.trim() !== '' ? title : undefined
    const created =
      wanted === undefined ? await createNote(vaultPath) : await createNote(vaultPath, wanted)
    if (created === null) return null

    const indexed = await indexNote(vaultPath, created)
    if (indexed === null) return null

    noteIndex.set(created, indexed)
    notifyVaultChanged([created], [])
    return {
      path: indexed.path,
      relativePath: indexed.relativePath,
      title: indexed.parsed.title,
    }
  })

  ipcMain.handle(
    'attachment:store',
    async (
      _event,
      noteRelativePath: unknown,
      offeredName: unknown,
      bytes: unknown,
    ): Promise<string | null> => {
      if (typeof noteRelativePath !== 'string' || typeof offeredName !== 'string') return null
      // Electron hands a Uint8Array across as one; anything else is a window
      // that has been changed without this being changed with it.
      if (!(bytes instanceof Uint8Array)) return null

      return await attach(noteRelativePath, offeredName, bytes)
    },
  )

  /**
   * The same thing from the other end: main asks for the file rather than
   * being handed one.
   *
   * A picker rather than bytes over the bridge, because the bytes are already
   * on this side — reading a file the window named would mean trusting a path
   * from the window, which is the one message this app does not take on trust.
   * Electron's dialog returns a path main chose to show and the user chose to
   * pick, and that is a different thing entirely.
   */
  ipcMain.handle(
    'attachment:choose',
    async (_event, noteRelativePath: unknown): Promise<string | null> => {
      if (typeof noteRelativePath !== 'string') return null
      if (mainWindow === null || mainWindow.isDestroyed()) return null

      const chosen = await dialog.showOpenDialog(mainWindow, {
        title: 'Attach a file',
        buttonLabel: 'Attach',
        properties: ['openFile'],
      })
      const picked = chosen.filePaths[0]
      if (chosen.canceled || picked === undefined) return null

      try {
        return await attach(noteRelativePath, basename(picked), await readFile(picked))
      } catch {
        // A file that cannot be read is not a crash. Nothing is inserted, and
        // the note is exactly as it was.
        return null
      }
    },
  )

  /**
   * Open an attached file in whatever the OS opens that kind of file with.
   *
   * A picture draws itself in the note, so this is for everything else — the
   * PDF you attached, which is otherwise a filename you can read and nothing
   * you can do. Attaching a file you cannot then open is half a feature.
   *
   * The window sends the link as the note wrote it, relative to the note, and
   * main resolves the two. Nothing else is opened: a link that lands outside
   * the vault is refused here rather than handed to the shell, and `link:open`
   * next door still only ever answers for http and https.
   */
  ipcMain.handle(
    'attachment:open',
    async (_event, noteRelativePath: unknown, href: unknown): Promise<boolean> => {
      if (typeof noteRelativePath !== 'string' || typeof href !== 'string') return false
      const vaultPath = currentConfig?.vaultPath
      if (vaultPath === undefined || vaultPath === null) return false

      const wanted = vaultRelativeHref(noteRelativePath, href)
      if (wanted === null) return false

      const full = join(vaultPath, ...wanted.split('/'))
      if (!isInsideVault(vaultPath, full)) return false
      // A markdown file in the vault is a note, and a note opens here. Handing
      // one to the OS would open somebody's other editor over the top of this.
      if (full.toLowerCase().endsWith('.md')) return false

      // openPath resolves with a message rather than rejecting; empty is
      // success. A file that has gone is not an error worth a dialog.
      return (await shell.openPath(full)) === ''
    },
  )

  ipcMain.handle(
    'note:rename',
    async (_event, notePath: unknown, title: unknown): Promise<VaultNote | null> => {
      if (typeof notePath !== 'string' || typeof title !== 'string') return null
      const vaultPath = currentConfig?.vaultPath
      if (vaultPath === undefined || vaultPath === null) return null
      if (!isInsideVault(vaultPath, notePath)) return null

      const renamed = await renameNote(vaultPath, notePath, title)
      if (renamed === null) return null

      noteIndex.delete(notePath)
      const indexed = await indexNote(vaultPath, renamed)
      if (indexed === null) return null
      noteIndex.set(renamed, indexed)

      // Nothing touched and nothing removed: a rename is not an edit and not a
      // deletion. Sending either would reload the editor the user is typing in,
      // or clear the selection they just renamed.
      notifyVaultChanged([], [])

      return {
        path: indexed.path,
        relativePath: indexed.relativePath,
        title: indexed.parsed.title,
      }
    },
  )

  /**
   * Delete a note, to the Recycle Bin.
   *
   * Not to a folder of our own that gets emptied when the app closes, which
   * was the other idea: that is less recoverable, not more — close Bureau and
   * it is gone for ever — and it is invisible, so getting a note back would
   * need the app that lost it. The Recycle Bin is somewhere you already know,
   * with a restore you already know, and it outlives this app entirely, which
   * is the same reason the notes are files in the first place.
   *
   * Bureau keeps no copy and no record. Rule two, still holding: the vault is
   * yours, and what is in it is exactly what you can see.
   */
  ipcMain.handle('note:delete', async (_event, notePath: unknown): Promise<boolean> => {
    if (typeof notePath !== 'string') return false
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return false
    // The same two locks as writing: inside the vault, and a markdown file.
    if (!isInsideVault(vaultPath, notePath)) return false
    if (!notePath.toLowerCase().endsWith('.md')) return false
    if (mainWindow === null) return false

    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Delete note',
      message: `Delete ${basename(notePath)}?`,
      // The dialog is the only place anyone will be told where it went, so it
      // says, rather than asking "are you sure" and leaving them to wonder.
      detail: 'It goes to the Recycle Bin and stays there until you empty it.',
      buttons: ['Move to Recycle Bin', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    if (answer.response !== 0) return false

    try {
      await shell.trashItem(notePath)
    } catch {
      // A drive with no bin, or a file something else has open. Reported back
      // rather than falling back to deleting it outright.
      return false
    }

    // We removed it, so we tell the index. The watcher will see the same
    // disappearance a moment later and find nothing left to do.
    handleRemove(notePath)
    return true
  })

  /**
   * Nest a note under another, by writing one line of its own frontmatter.
   *
   * The app rewriting a note you wrote is the thing rule one guards against,
   * so note what this is not: it is not a move, not a background action, and
   * not a whole-file rewrite. It changes one key because you dragged one row
   * onto another, and the file stays exactly where it was.
   */
  ipcMain.handle(
    'note:set-parent',
    async (_event, childPath: unknown, parentTitle: unknown): Promise<boolean> => {
      if (typeof childPath !== 'string') return false
      if (parentTitle !== null && typeof parentTitle !== 'string') return false

      const vaultPath = currentConfig?.vaultPath
      if (vaultPath === undefined || vaultPath === null) return false
      if (!isInsideVault(vaultPath, childPath)) return false

      const text = await readNote(childPath)
      if (text === null) return false

      const updated = withFrontmatterKey(text, 'parent', parentTitle)
      if (updated === text) return true

      try {
        await writeNote(childPath, updated)
      } catch {
        return false
      }

      // We wrote it, so the watcher will ignore its own echo and never index
      // it. Telling the window is how the tree redraws and how the editor
      // learns that the note it has open has changed underneath it.
      const indexed = await indexNote(vaultPath, childPath)
      if (indexed === null) return false
      noteIndex.set(childPath, indexed)
      notifyVaultChanged([childPath], [])
      return true
    },
  )

  ipcMain.handle('note:daily', async (): Promise<VaultNote | null> => {
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return null

    // What yesterday left open, from the index rather than from disk: it is
    // already parsed, and the note being carried from is one we indexed when
    // it was written.
    const today = isoDate(new Date())
    const before = previousDaily(noteIndex, today)
    const carried = before === null ? [] : openTaskLines(before)

    const made = await openDailyNote(vaultPath, new Date(), carried)
    if (made === null) return null

    // Both files were written by us, so the watcher will ignore its own echo
    // and never index them. Whoever writes a file is responsible for telling
    // the index about it.
    let daily: VaultNote | null = null
    for (const path of [made.notePath, made.templatePath]) {
      const indexed = await indexNote(vaultPath, path)
      if (indexed === null) continue
      noteIndex.set(path, indexed)
      if (path !== made.notePath) continue
      daily = {
        path: indexed.path,
        relativePath: indexed.relativePath,
        title: indexed.parsed.title,
      }
    }

    notifyVaultChanged([], [])
    return daily
  })

  ipcMain.handle('note:backlinks', (_event, notePath: unknown): readonly VaultNote[] => {
    if (typeof notePath !== 'string') return []
    const targets = buildLinkTargets(noteIndex)
    return backlinksTo(noteIndex, targets, notePath).flatMap((path) => {
      const note = noteIndex.get(path)
      if (note === undefined) return []
      return [{ path: note.path, relativePath: note.relativePath, title: note.parsed.title }]
    })
  })

  ipcMain.handle('note:for-event', async (_event, value: unknown): Promise<VaultNote | null> => {
    const wanted = eventFromWindow(value)
    if (wanted === null) return null
    return openEventNote(wanted)
  })

  ipcMain.handle('note:for-thread', async (_event, value: unknown): Promise<VaultNote | null> => {
    const wanted = threadFromWindow(value)
    if (wanted === null) return null
    return openThreadNote(wanted)
  })

  ipcMain.handle(
    'note:for-thread-draft',
    async (_event, value: unknown, quote: unknown): Promise<VaultNote | null> => {
      const wanted = threadFromWindow(value)
      if (wanted === null) return null
      return openThreadDraft(wanted, typeof quote === 'string' ? quote : '')
    },
  )

  /* -- Google, read-only: the account and what it can read ----------------- */

  ipcMain.handle('google:status', async (): Promise<GoogleStatus> => {
    await rereadGoogleClient()
    return googleStatus()
  })

  ipcMain.handle('google:connect', async (): Promise<GoogleStatus> => {
    await rereadGoogleClient()
    return connectGoogle()
  })

  ipcMain.handle('google:disconnect', async (): Promise<GoogleStatus> => {
    await forgetTokens()
    googleError = null
    // Signing out is not a failed fetch: it is you saying this app may not
    // know these things any more, and an observation made from what it knew a
    // minute ago would be the app disagreeing with that.
    forgetSeen()
    return googleStatus()
  })

  ipcMain.handle('calendar:today', (): Promise<TodayEvents> => todayEvents())

  ipcMain.handle('mail:waiting', (): Promise<MailInbox> => waitingMail())

  ipcMain.handle('mail:thread', (_event, threadId: unknown): Promise<MailConversation> => {
    if (typeof threadId !== 'string') {
      return Promise.resolve({ state: 'error', message: 'No thread was asked for.' })
    }
    return readMailThread(threadId)
  })

  /* -- the operating system, which only main can reach --------------------- */

  // Links leave the app entirely. openExternally already refuses anything that
  // is not http or https, so a note containing file:// or a custom scheme
  // cannot use a click to reach the rest of the machine.
  ipcMain.on('link:open', (_event, url: unknown) => {
    if (typeof url !== 'string') return
    void openExternally(url)
  })

  /**
   * The clipboard, which the window cannot reach and main can.
   *
   * Fire and forget, like opening a link: the window is telling the operating
   * system something rather than asking it a question.
   */
  ipcMain.on('clipboard:write', (_event, text: unknown) => {
    if (typeof text === 'string' && text !== '') clipboard.writeText(text)
  })

  /* -- the app itself ------------------------------------------------------ */

  ipcMain.handle('app:paths', (): AppPaths => ({
    configFile: settingsFile,
    tokenFile,
    userData: app.getPath('userData'),
    version: app.getVersion(),
    electron: process.versions['electron'] ?? '',
  }))
}

async function start(): Promise<void> {
  applyContentSecurityPolicy()
  serveVaultFiles()

  settingsFile = configFile(app.getPath('userData'))
  tokenFile = join(app.getPath('userData'), 'google-tokens.bin')
  currentConfig = await loadConfig(settingsFile)
  googleTokens = await loadTokens()

  registerHandlers()

  if (currentConfig.vaultPath !== null) {
    noteIndex = await buildIndex(currentConfig.vaultPath)
    await startWatching(currentConfig.vaultPath)
  }

  await createWindow(currentConfig)
}

// No `!== 'darwin'` guard and no `activate` handler. Bureau builds one target,
// says "Recycle Bin" in its delete dialog, and encrypts with DPAPI: a macOS
// branch here could never run and could never be tested, and implies a
// portability the rest of this code does not have.
app.on('window-all-closed', () => {
  app.quit()
})

let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  event.preventDefault()
  void (async (): Promise<void> => {
    await askWindowToFlush()
    await flushConfigSave()
    await watcher?.close()
    app.quit()
  })()
})

/**
 * The scheme has to be declared before the app is ready, and nowhere later.
 *
 * `standard` is what gives it a host and relative paths; `secure` is what stops
 * Chromium treating it as untrustworthy content on a page that is otherwise
 * secure, which would drop the picture without saying why. It is deliberately
 * not `supportFetchAPI` and not `corsEnabled`: the window displays these, it
 * never reads one, and a scheme script can fetch is a scheme script can
 * exfiltrate a note through.
 */
protocol.registerSchemesAsPrivileged([
  { scheme: ATTACHMENT_SCHEME, privileges: { standard: true, secure: true, stream: true } },
])

/**
 * One Bureau at a time.
 *
 * Two instances would watch the same vault, hold editors on the same note, and
 * write the same config file over each other. With atomic writes and a rule
 * that the file on disk wins, a second copy is the one thing that could make
 * the app fight itself. A second launch focuses the window that already exists.
 */
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  void app.whenReady().then(start)
} else {
  app.quit()
}
