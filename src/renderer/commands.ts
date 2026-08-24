import type { SearchResult, VaultNote } from '../shared/types'

export interface OverlayItem {
  readonly id: string
  readonly label: string
  readonly hint?: string
  readonly hidden?: true
}

export type OverlayKind = 'palette' | 'switcher' | 'search'

export interface Hotkey {
  readonly key: string
  readonly ctrl?: boolean
  readonly shift?: boolean
  readonly alt?: boolean
}

export interface Command {
  readonly id: string
  readonly label: string
  readonly hotkey?: Hotkey
  readonly run: () => void
  readonly hidden?: true
}

export interface KeyPress {
  readonly key: string
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
}

export function hotkeyMatches(press: KeyPress, hotkey: Hotkey): boolean {
  return (
    press.key.toLowerCase() === hotkey.key.toLowerCase() &&
    press.ctrlKey === (hotkey.ctrl ?? false) &&
    press.shiftKey === (hotkey.shift ?? false) &&
    press.altKey === (hotkey.alt ?? false) &&
    !press.metaKey
  )
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  escape: 'Esc',
  enter: 'Enter',
}

export function formatHotkey(hotkey: Hotkey): string {
  const parts: string[] = []
  if (hotkey.ctrl === true) parts.push('Ctrl')
  if (hotkey.shift === true) parts.push('Shift')
  if (hotkey.alt === true) parts.push('Alt')
  const key = hotkey.key.toLowerCase()
  parts.push(KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : hotkey.key))
  return parts.join(' ')
}

export interface FuzzyMatch {
  readonly score: number
  readonly positions: readonly number[]
}

const WORD_CHARACTER = /[a-z0-9]/

export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return { score: 0, positions: [] }

  const haystack = text.toLowerCase()
  const positions: number[] = []
  let score = 0
  let from = 0
  let previous = -1

  for (const character of wanted) {
    if (character === ' ') continue

    const at = haystack.indexOf(character, from)
    if (at === -1) return null
    positions.push(at)

    if (at === previous + 1) score += 8
    if (at === 0) {
      score += 12
    } else {
      const before = haystack[at - 1]
      if (before !== undefined && !WORD_CHARACTER.test(before)) score += 6
    }
    score -= Math.min(at - from, 4)

    previous = at
    from = at + 1
  }

  return { score: score - Math.floor(haystack.length / 12), positions }
}

export function revealed(item: OverlayItem, query: string): boolean {
  if (item.hidden !== true) return true
  return query.trim().toLowerCase() === item.label.trim().toLowerCase()
}

export interface Ranked<T> {
  readonly item: T
  readonly positions: readonly number[]
}

export function rank<T>(
  items: readonly T[],
  query: string,
  label: (item: T) => string,
): readonly Ranked<T>[] {
  return items
    .map((item, index) => ({ item, index, match: fuzzyMatch(query, label(item)) }))
    .filter((entry): entry is { item: T; index: number; match: FuzzyMatch } => entry.match !== null)
    .sort((a, b) => b.match.score - a.match.score || a.index - b.index)
    .map((entry) => ({ item: entry.item, positions: entry.match.positions }))
}

export function overlayItemsFor(
  kind: OverlayKind,
  sources: {
    readonly commands: readonly Command[]
    readonly notes: readonly VaultNote[]
    readonly results: readonly SearchResult[]
  },
): OverlayItem[] {
  if (kind === 'palette') {
    return sources.commands.map((command) => ({
      id: command.id,
      label: command.label,
      hint: command.hotkey === undefined ? undefined : formatHotkey(command.hotkey),
      hidden: command.hidden,
    }))
  }

  if (kind === 'switcher') {
    return sources.notes.map((note) => ({
      id: note.path,
      label: note.title,
      hint: note.relativePath,
    }))
  }

  return sources.results.map((result) => ({
    id: result.path,
    label: result.title,
    hint: result.hits[0]?.text,
  }))
}

export function hotkeyLabels(commands: readonly Command[]): Readonly<Record<string, string>> {
  const labels: Record<string, string> = {}
  for (const command of commands) {
    if (command.hotkey !== undefined) labels[command.id] = formatHotkey(command.hotkey)
  }
  return labels
}

export function labelWithKey(label: string, key: string | undefined): string {
  return key === undefined || key === '' ? label : `${label} (${key})`
}

const MODIFIERS = ['ctrl', 'shift', 'alt'] as const

const STANDALONE = /^(escape|f[1-9]|f1[0-2])$/

export function writeHotkey(hotkey: Hotkey): string {
  const parts: string[] = []
  if (hotkey.ctrl === true) parts.push('ctrl')
  if (hotkey.shift === true) parts.push('shift')
  if (hotkey.alt === true) parts.push('alt')
  parts.push(hotkey.key.toLowerCase())
  return parts.join('+')
}

export function readHotkey(written: string): Hotkey | null {
  const parts = written.trim().toLowerCase().split('+')
  if (parts.length === 1 && parts[0] === '') return null

  const last = parts.pop() ?? ''
  const key = last === '' ? '+' : last

  const modifiers = parts.filter((part) => part !== '')
  if (modifiers.some((part) => !MODIFIERS.includes(part as (typeof MODIFIERS)[number]))) return null

  return {
    key,
    ctrl: modifiers.includes('ctrl'),
    shift: modifiers.includes('shift'),
    alt: modifiers.includes('alt'),
  }
}

export function hotkeyFromEvent(press: KeyPress): Hotkey | null {
  const key = press.key.toLowerCase()
  if (key === 'control' || key === 'shift' || key === 'alt' || key === 'meta') return null
  if (press.metaKey) return null
  return { key, ctrl: press.ctrlKey, shift: press.shiftKey, alt: press.altKey }
}

export function isUsableHotkey(hotkey: Hotkey): boolean {
  if (hotkey.ctrl === true || hotkey.alt === true) return true
  return STANDALONE.test(hotkey.key.toLowerCase())
}

export function withHotkeys(
  commands: readonly Command[],
  overrides: Readonly<Record<string, string>>,
): readonly Command[] {
  return commands.map((command) => {
    const written = overrides[command.id]
    if (written === undefined) return command
    const hotkey = readHotkey(written)
    return hotkey === null ? { ...command, hotkey: undefined } : { ...command, hotkey }
  })
}

export function sameHotkey(a: Hotkey, b: Hotkey): boolean {
  return (
    a.key.toLowerCase() === b.key.toLowerCase() &&
    (a.ctrl ?? false) === (b.ctrl ?? false) &&
    (a.shift ?? false) === (b.shift ?? false) &&
    (a.alt ?? false) === (b.alt ?? false)
  )
}

export function conflictingCommand(
  commands: readonly Command[],
  wanted: Hotkey,
  exceptId: string,
): Command | null {
  for (const command of commands) {
    if (command.id === exceptId || command.hotkey === undefined) continue
    if (sameHotkey(command.hotkey, wanted)) return command
  }
  return null
}
