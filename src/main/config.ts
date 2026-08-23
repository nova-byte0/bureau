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

/** Where the config lives, given Electron's userData directory. */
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

/** A setting that is only meaningful as a non-empty string, else absent. */
function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** A theme we know how to draw, or the dark one this app was designed in. */
function parseTheme(value: unknown): Theme {
  return value === 'light' ? 'light' : 'dark'
}

/**
 * The hotkeys somebody has changed, keeping only what makes sense.
 *
 * Hand-edited like everything else in this file, so anything that is not a
 * string against a string is dropped rather than trusted. A binding that has
 * been mangled costs you one shortcut; a config that refuses to load costs you
 * the app.
 */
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

/**
 * Turn whatever was in the file into a usable config.
 *
 * This never throws and never rejects a file. Anything unrecognised falls back
 * to its default, because a config we cannot read is not a reason to refuse to
 * start — it is a reason to start with the defaults and write a good one back.
 */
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

/**
 * Take the Google client out of the file again, and nothing else.
 *
 * Settings can set the client id now, but the file is still a way in, and the
 * app holds the config in memory and writes it back when it quits — which
 * would silently undo an edit made while it was running. Re-reading the whole
 * file is not the fix either: window bounds and panel visibility are written
 * on a debounce, so the copy in memory is often the newer one. Only the two
 * fields the window cannot change on its own are taken back off disk, and the
 * client secret is one of them because nothing but the file can set it.
 */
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

/**
 * Read the config, falling back to defaults if it is missing or unreadable.
 *
 * The byte order mark is stripped before parsing. This file is meant to be
 * hand-edited — that is a documented way in, and the sidebar names the path —
 * and on Windows the obvious tools for editing it disagree about whether a
 * UTF-8 file starts with one. Notepad writes a BOM. PowerShell 5 writes a BOM
 * for `Set-Content -Encoding utf8`. `JSON.parse` refuses all of them.
 *
 * The failure that caused is the reason this exists: the whole file reads as
 * unreadable, so the app falls back to defaults, and the next save writes
 * those defaults over what you edited. You lose the vault path and the client
 * id for putting a BOM in front of them.
 */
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

/**
 * Write the config to a temporary file and rename it over the real one.
 *
 * The rename is atomic, so a crash mid-write leaves either the old config or
 * the new one. The same reasoning will apply, much more urgently, to notes.
 */
export async function saveConfig(file: string, config: AppConfig): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}
