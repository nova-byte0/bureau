import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CONFIG,
  configFile,
  loadConfig,
  parseConfig,
  saveConfig,
  withGoogleClient,
} from './config'

describe('parseConfig', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'vaultPath=somewhere'],
    ['a number', 7],
    ['an array', [{ vaultPath: '/notes' }]],
  ])('falls back to defaults for %s', (_label, value) => {
    expect(parseConfig(value)).toEqual(DEFAULT_CONFIG)
  })

  it('keeps a vault path that is a non-empty string', () => {
    const windowsPath = String.raw`D:\Notes\Bureau`
    expect(parseConfig({ vaultPath: windowsPath }).vaultPath).toBe(windowsPath)
  })

  it('treats an empty vault path as no vault', () => {
    expect(parseConfig({ vaultPath: '' }).vaultPath).toBeNull()
  })

  it('treats a non-string vault path as no vault', () => {
    expect(parseConfig({ vaultPath: 42 }).vaultPath).toBeNull()
  })

  it('keeps window bounds it recognises', () => {
    const config = parseConfig({ windowBounds: { width: 900, height: 600, x: 20, y: 40 } })
    expect(config.windowBounds).toEqual({ width: 900, height: 600, x: 20, y: 40 })
  })

  it('falls back field by field rather than discarding the whole block', () => {
    const config = parseConfig({ windowBounds: { width: 900, height: 'tall', y: 40 } })
    expect(config.windowBounds).toEqual({
      width: 900,
      height: DEFAULT_CONFIG.windowBounds.height,
      x: null,
      y: 40,
    })
  })

  it('remembers the sidebar being hidden', () => {
    expect(parseConfig({ sidebarVisible: false }).sidebarVisible).toBe(false)
  })

  it('shows the sidebar when the setting is missing or nonsense', () => {
    expect(parseConfig({}).sidebarVisible).toBe(true)
    expect(parseConfig({ sidebarVisible: 'no' }).sidebarVisible).toBe(true)
  })

  it('remembers the backlinks panel being hidden', () => {
    expect(parseConfig({ backlinksVisible: false }).backlinksVisible).toBe(false)
  })

  it('shows the backlinks panel when the setting is missing or nonsense', () => {
    expect(parseConfig({}).backlinksVisible).toBe(true)
    expect(parseConfig({ backlinksVisible: 'yes' }).backlinksVisible).toBe(true)
  })

  it('reads the two panel settings independently', () => {
    const config = parseConfig({ sidebarVisible: false, backlinksVisible: true })
    expect(config.sidebarVisible).toBe(false)
    expect(config.backlinksVisible).toBe(true)
  })

  it('reads a Google client id that was typed in by hand', () => {
    const config = parseConfig({
      googleClientId: '  000000000000-invented.apps.googleusercontent.com  ',
      googleClientSecret: 'INVENTED-not-actually-a-secret',
    })
    expect(config.googleClientId).toBe('000000000000-invented.apps.googleusercontent.com')
    expect(config.googleClientSecret).toBe('INVENTED-not-actually-a-secret')
  })

  it.each([
    ['missing', {}],
    ['empty', { googleClientId: '' }],
    ['only spaces', { googleClientId: '   ' }],
    ['not a string', { googleClientId: 12345 }],
  ])('treats a client id that is %s as not configured', (_label, value) => {
    expect(parseConfig(value).googleClientId).toBeNull()
  })

  it('allows a client id with no secret, since PKCE is what protects the flow', () => {
    const config = parseConfig({ googleClientId: 'an-id' })
    expect(config.googleClientId).toBe('an-id')
    expect(config.googleClientSecret).toBeNull()
  })

  it('refuses a window with no area', () => {
    const config = parseConfig({ windowBounds: { width: 0, height: -20 } })
    expect(config.windowBounds.width).toBe(DEFAULT_CONFIG.windowBounds.width)
    expect(config.windowBounds.height).toBe(DEFAULT_CONFIG.windowBounds.height)
  })
})

describe('loadConfig and saveConfig', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'bureau-config-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('returns defaults when there is no config file yet', async () => {
    await expect(loadConfig(configFile(directory))).resolves.toEqual(DEFAULT_CONFIG)
  })

  it('returns defaults rather than throwing on a corrupt file', async () => {
    const file = configFile(directory)
    await writeFile(file, '{ this is not json', 'utf8')
    await expect(loadConfig(file)).resolves.toEqual(DEFAULT_CONFIG)
  })

  it('reads a file that starts with a byte order mark', async () => {
    // Notepad writes one. PowerShell writes one for `Set-Content -Encoding
    // utf8`. Both are ways somebody edits this file by hand on Windows, and
    // JSON.parse refuses every one of them — which used to mean the whole
    // config read as unreadable and the next save wrote defaults over it.
    const file = configFile(directory)
    const config = { ...DEFAULT_CONFIG, vaultPath: join(directory, 'Bureau') }
    await writeFile(file, '\uFEFF' + JSON.stringify(config), 'utf8')
    await expect(loadConfig(file)).resolves.toEqual(config)
  })

  it('still refuses a file that is broken as well as marked', async () => {
    const file = configFile(directory)
    await writeFile(file, '\uFEFF{ still not json', 'utf8')
    await expect(loadConfig(file)).resolves.toEqual(DEFAULT_CONFIG)
  })

  it('round-trips a saved config', async () => {
    const file = configFile(directory)
    const config = {
      vaultPath: join(directory, 'Bureau'),
      windowBounds: { width: 1280, height: 800, x: 100, y: 50 },
      sidebarVisible: false,
      backlinksVisible: false,
      googleClientId: '000000000000-invented.apps.googleusercontent.com',
      googleClientSecret: null,
      theme: 'light' as const,
      hotkeys: { 'note.new': 'ctrl+alt+n' },
    }
    await saveConfig(file, config)
    await expect(loadConfig(file)).resolves.toEqual(config)
  })

  it('leaves no temporary file behind', async () => {
    const file = configFile(directory)
    await saveConfig(file, DEFAULT_CONFIG)
    expect(await readdir(directory)).toEqual(['config.json'])
  })

  it('creates the directory if Electron has not made it yet', async () => {
    const file = configFile(join(directory, 'userData'))
    await saveConfig(file, DEFAULT_CONFIG)
    await expect(loadConfig(file)).resolves.toEqual(DEFAULT_CONFIG)
  })
})

describe('withGoogleClient', () => {
  const inMemory = {
    ...DEFAULT_CONFIG,
    vaultPath: String.raw`D:\Notes`,
    sidebarVisible: false,
    windowBounds: { width: 1280, height: 800, x: 10, y: 20 },
  }

  it('takes a client id that was typed into the file while the app was running', () => {
    const onDisk = { ...DEFAULT_CONFIG, googleClientId: 'an-id', googleClientSecret: 'a-secret' }
    const merged = withGoogleClient(inMemory, onDisk)
    expect(merged.googleClientId).toBe('an-id')
    expect(merged.googleClientSecret).toBe('a-secret')
  })

  it('keeps everything the window owns, which the file may not have caught up with', () => {
    const onDisk = { ...DEFAULT_CONFIG, googleClientId: 'an-id' }
    const merged = withGoogleClient(inMemory, onDisk)
    expect(merged.vaultPath).toBe(inMemory.vaultPath)
    expect(merged.sidebarVisible).toBe(false)
    expect(merged.windowBounds).toEqual(inMemory.windowBounds)
  })

  it('notices a client id being taken back out again', () => {
    const configured = { ...inMemory, googleClientId: 'an-id' }
    expect(withGoogleClient(configured, DEFAULT_CONFIG).googleClientId).toBeNull()
  })

  it('changes nothing when the file says what memory already said', () => {
    const configured = { ...inMemory, googleClientId: 'an-id' }
    expect(withGoogleClient(configured, { ...DEFAULT_CONFIG, googleClientId: 'an-id' })).toBe(
      configured,
    )
  })
})
