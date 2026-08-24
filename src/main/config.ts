import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AppConfig, Theme, WindowBounds, WrittenHotkey } from '../shared/types'

const DEFAULT_BOUNDS: WindowBounds = { width: 1100, height: 760, x: null, y: null }

export const DEFAULT_CONFIG: AppConfig = {
  vaultPath: null,
  windowBounds: DEFAULT_BOUNDS,
  sidebarVisible: true,
  backlinksVisible: true,
  googleClientId: null,
  googleClientSecret: null,
  theme: 'dark',
  hotkeys: {},
}

export function configFile(userDataPath: string): string {
  return join(userDataPath, 'config.json')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function parseTheme(value: unknown): Theme {
  return value === 'light' ? 'light' : 'dark'
}

function parseHotkeys(value: unknown): Readonly<Record<string, WrittenHotkey>> {
  if (!isRecord(value)) return {}
  const kept: Record<string, WrittenHotkey> = {}
  for (const [id, written] of Object.entries(value)) {
    if (typeof written === 'string' && written.trim() !== '') kept[id] = written.trim()
  }
  return kept
}

function parseBounds(value: unknown): WindowBounds {
  if (!isRecord(value)) return DEFAULT_BOUNDS
  return {
    width: positiveNumber(value['width'], DEFAULT_BOUNDS.width),
    height: positiveNumber(value['height'], DEFAULT_BOUNDS.height),
    x: finiteOrNull(value['x']),
    y: finiteOrNull(value['y']),
  }
}

export function parseConfig(value: unknown): AppConfig {
  if (!isRecord(value)) return DEFAULT_CONFIG
  const vaultPath = value['vaultPath']
  const sidebarVisible = value['sidebarVisible']
  const backlinksVisible = value['backlinksVisible']
  return {
    vaultPath: typeof vaultPath === 'string' && vaultPath.length > 0 ? vaultPath : null,
    windowBounds: parseBounds(value['windowBounds']),
    sidebarVisible:
      typeof sidebarVisible === 'boolean' ? sidebarVisible : DEFAULT_CONFIG.sidebarVisible,
    backlinksVisible:
      typeof backlinksVisible === 'boolean' ? backlinksVisible : DEFAULT_CONFIG.backlinksVisible,
    googleClientId: textOrNull(value['googleClientId']),
    googleClientSecret: textOrNull(value['googleClientSecret']),
    theme: parseTheme(value['theme']),
    hotkeys: parseHotkeys(value['hotkeys']),
  }
}

export function withGoogleClient(inMemory: AppConfig, onDisk: AppConfig): AppConfig {
  if (
    inMemory.googleClientId === onDisk.googleClientId &&
    inMemory.googleClientSecret === onDisk.googleClientSecret
  ) {
    return inMemory
  }
  return {
    ...inMemory,
    googleClientId: onDisk.googleClientId,
    googleClientSecret: onDisk.googleClientSecret,
  }
}

export async function loadConfig(file: string): Promise<AppConfig> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return DEFAULT_CONFIG
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return DEFAULT_CONFIG
  }

  return parseConfig(parsed)
}

export async function saveConfig(file: string, config: AppConfig): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}
