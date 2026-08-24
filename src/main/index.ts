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
  Heading,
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

const devRendererUrl = process.env['ELECTRON_RENDERER_URL']
const isDev = devRendererUrl !== undefined

const contentSecurityPolicy = [
  "default-src 'self'",
  isDev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: ${ATTACHMENT_SCHEME}:`,
  "font-src 'self' data:",
  isDev ? "connect-src 'self' ws:" : "connect-src 'self'",
].join('; ')

let mainWindow: BrowserWindow | null = null
let currentConfig: AppConfig | null = null
let noteIndex = new Map<string, IndexedNote>()
let watcher: FSWatcher | null = null
let settingsFile = ''
let tokenFile = ''
let pendingSave: NodeJS.Timeout | null = null
let googleTokens: GoogleTokens | null = null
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
      return new Response(null, { status: 404 })
    }
  })
}

async function attach(
  noteRelativePath: string,
  offeredName: string,
  bytes: Uint8Array,
): Promise<string | null> {
  const vaultPath = currentConfig?.vaultPath
  if (vaultPath === undefined || vaultPath === null) return null

  const stored = await storeAttachment(vaultPath, offeredName, bytes, new Date())
  if (stored === null) return null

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

async function openExternally(url: string): Promise<void> {
  const protocol = protocolOf(url)
  if (protocol === 'http:' || protocol === 'https:') {
    await shell.openExternal(url)
  }
}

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

// The one place the palette is duplicated outside styles.css: Windows paints the
// title-bar buttons before any CSS loads. Change both when a theme colour changes.
const CHROME: Readonly<Record<Theme, { bar: string; symbol: string; ground: string }>> = {
  dark: {
    bar: '#1c1815',
    symbol: '#e8dfd2',
    ground: '#1c1815',
  },
  light: {
    bar: '#efeae1',
    symbol: '#362f28',
    ground: '#efeae1',
  },
}

const CHROME_HEIGHT = 40

function applyChrome(window: BrowserWindow, theme: Theme): void {
  const chrome = CHROME[theme]
  window.setTitleBarOverlay({
    color: chrome.bar,
    symbolColor: chrome.symbol,
    height: CHROME_HEIGHT,
  })
  window.setBackgroundColor(chrome.ground)
}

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

const FLUSH_TIMEOUT_MS = 2000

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

function suggestedVaultPath(): string {
  return join(app.getPath('documents'), 'Bureau')
}

async function setVaultPath(vaultPath: string): Promise<AppConfig> {
  await ensureVault(vaultPath)
  currentConfig = { ...(currentConfig ?? DEFAULT_CONFIG), vaultPath }
  await saveConfig(settingsFile, currentConfig)
  noteIndex = await buildIndex(vaultPath)
  await startWatching(vaultPath)
  return currentConfig
}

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

async function rereadGoogleClient(): Promise<void> {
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

let seenThreads: SeenFetch<readonly MailThread[]> | null = null
let seenEvents: SeenFetch<readonly CalendarEvent[]> | null = null

function seenAtGoogle(now: number): SeenAtGoogle {
  return {
    threads: fresh(seenThreads, now, NOTHING_SEEN.threads),
    events: fresh(seenEvents, now, NOTHING_SEEN.events),
  }
}

function forgetSeen(): void {
  seenThreads = null
  seenEvents = null
}

async function todayEvents(): Promise<TodayEvents> {
  try {
    const access = await liveAccessToken()
    if ('problem' in access) return { state: 'error', message: access.problem }
    const events = await fetchEvents(access.token, dayWindow(new Date()))
    seenEvents = { what: events, at: Date.now() }
    return { state: 'events', events }
  } catch (error) {
    seenEvents = null
    return {
      state: 'error',
      message: error instanceof Error ? error.message : 'Could not reach Google.',
    }
  }
}

async function waitingMail(): Promise<MailInbox> {
  if (googleTokens !== null && !hasScope(googleTokens, MAIL_SCOPE)) {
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

async function openNoteClaiming(claim: {
  readonly field: string
  readonly key: string
  readonly title: string
  readonly when: Date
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
    return null
  }

  const indexed = await indexNote(vaultPath, created)
  if (indexed === null) return null
  noteIndex.set(created, indexed)
  notifyVaultChanged([created], [])

  return asVaultNote(indexed)
}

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

const MAX_QUOTE = 4_000

async function openThreadDraft(thread: MailThread, quote: string): Promise<VaultNote | null> {
  const note = await openThreadNote(thread)
  if (note === null) return null

  const existing = await readNote(note.path)
  if (existing === null) return note

  const withDraft = withReplySection(
    existing,
    replySection(thread.fromAddress, quote.slice(0, MAX_QUOTE)),
  )
  if (withDraft === existing) return note

  try {
    await writeNote(note.path, withDraft)
  } catch {
    return note
  }

  const vaultPath = currentConfig?.vaultPath
  if (vaultPath === undefined || vaultPath === null) return note

  const indexed = await indexNote(vaultPath, note.path)
  if (indexed === null) return note
  noteIndex.set(note.path, indexed)
  notifyVaultChanged([note.path], [])

  return asVaultNote(indexed)
}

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
  ipcMain.handle('config:get', (): AppConfig => currentConfig ?? DEFAULT_CONFIG)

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

  ipcMain.handle('vault:tally', (): VaultTally => tally(noteIndex, buildLinkTargets(noteIndex)))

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

  ipcMain.handle('note:read', async (_event, notePath: unknown): Promise<string | null> => {
    if (typeof notePath !== 'string') return null
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return null
    if (!isInsideVault(vaultPath, notePath)) return null
    return readNote(notePath)
  })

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
      if (!isInsideVault(vaultPath, notePath)) return false
      if (!notePath.toLowerCase().endsWith('.md')) return false
      try {
        await writeNote(notePath, text)
        const updated = await indexNote(vaultPath, notePath)
        if (updated !== null) noteIndex.set(notePath, updated)
        return true
      } catch {
        return false
      }
    },
  )

  ipcMain.handle('note:create', async (_event, title: unknown): Promise<VaultNote | null> => {
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return null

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
      if (!(bytes instanceof Uint8Array)) return null

      return await attach(noteRelativePath, offeredName, bytes)
    },
  )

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
        return null
      }
    },
  )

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
      if (full.toLowerCase().endsWith('.md')) return false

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

      notifyVaultChanged([], [])

      return {
        path: indexed.path,
        relativePath: indexed.relativePath,
        title: indexed.parsed.title,
      }
    },
  )

  ipcMain.handle('note:delete', async (_event, notePath: unknown): Promise<boolean> => {
    if (typeof notePath !== 'string') return false
    const vaultPath = currentConfig?.vaultPath
    if (vaultPath === undefined || vaultPath === null) return false
    if (!isInsideVault(vaultPath, notePath)) return false
    if (!notePath.toLowerCase().endsWith('.md')) return false
    if (mainWindow === null) return false

    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Delete note',
      message: `Delete ${basename(notePath)}?`,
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
      return false
    }

    handleRemove(notePath)
    return true
  })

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

    const today = isoDate(new Date())
    const before = previousDaily(noteIndex, today)
    const carried = before === null ? [] : openTaskLines(before)

    const made = await openDailyNote(vaultPath, new Date(), carried)
    if (made === null) return null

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

  ipcMain.handle('note:outline', (_event, notePath: unknown): readonly Heading[] => {
    if (typeof notePath !== 'string') return []
    return noteIndex.get(notePath)?.parsed.headings ?? []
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

  ipcMain.on('link:open', (_event, url: unknown) => {
    if (typeof url !== 'string') return
    void openExternally(url)
  })

  ipcMain.on('clipboard:write', (_event, text: unknown) => {
    if (typeof text === 'string' && text !== '') clipboard.writeText(text)
  })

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

// Must run before app-ready. `standard` gives it a host and relative paths;
// `secure` stops Chromium dropping it as untrusted content. Deliberately not
// fetchable from script: the window displays these and never reads one.
protocol.registerSchemesAsPrivileged([
  { scheme: ATTACHMENT_SCHEME, privileges: { standard: true, secure: true, stream: true } },
])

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
