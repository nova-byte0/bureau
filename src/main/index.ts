import { BrowserWindow, app, ipcMain, session, shell } from 'electron'
import { fileURLToPath } from 'node:url'
import type { AppConfig } from '../shared/types'
import { DEFAULT_CONFIG, configFile, loadConfig, saveConfig } from './config'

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
  "img-src 'self' data:",
  "font-src 'self' data:",
  isDev ? "connect-src 'self' ws:" : "connect-src 'self'",
].join('; ')

let currentConfig: AppConfig | null = null
let settingsFile = ''
let pendingSave: NodeJS.Timeout | null = null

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
    // Matches the renderer's background so there is no white flash on open.
    backgroundColor: '#14120f',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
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

async function start(): Promise<void> {
  applyContentSecurityPolicy()

  settingsFile = configFile(app.getPath('userData'))
  currentConfig = await loadConfig(settingsFile)

  ipcMain.handle('config:get', (): AppConfig => currentConfig ?? DEFAULT_CONFIG)

  await createWindow(currentConfig)
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && currentConfig !== null) {
    void createWindow(currentConfig)
  }
})

let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  event.preventDefault()
  void flushConfigSave().finally(() => {
    app.quit()
  })
})

void app.whenReady().then(start)
