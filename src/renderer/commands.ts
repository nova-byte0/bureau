/**
 * One registry, two surfaces.
 *
 * Every action the app can take is a command with an id, a label, an optional
 * key, and a function. The palette lists them, the switcher uses the same
 * matching over note titles instead, and a hotkey is only a command with a key
 * attached. This is the seam later features plug into: "Sync calendar" and
 * "Draft a reply" become commands rather than more buttons in the chrome.
 *
 * Nothing here touches the DOM, so all of it can be tested as ordinary
 * functions.
 */

import type { SearchResult, VaultNote } from '../shared/types'

/** A row in the floating list. Defined here because what fills it is decided here. */
export interface OverlayItem {
  readonly id: string
  readonly label: string
  /** Shown dimmed on the right: a hotkey, where the note lives, a matching line. */
  readonly hint?: string
  /** Absent from the list until its label is typed in full. See `revealed`. */
  readonly hidden?: true
}

export type OverlayKind = 'palette' | 'switcher' | 'search'

export interface Hotkey {
  /** Lowercase, as `KeyboardEvent.key` reports it: 'p', 'o', 'enter'. */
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
  /**
   * Kept out of the palette until somebody types its name exactly.
   *
   * The app's rule is that a mechanism nobody can see is not a feature, and
   * this is the one deliberate exception to it: a thing whose whole value is
   * that it has no way in. An explicit flag on one command is what stops that
   * exception from spreading — anything not marked is listed, as before.
   */
  readonly hidden?: true
}

/** The part of a keyboard event that matters here. KeyboardEvent satisfies it. */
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
    // Nothing binds the Windows key, and a stray meta must not fire a command.
    !press.metaKey
  )
}

/**
 * Keys whose name is not what you would want to read in a tooltip.
 *
 * `KeyboardEvent.key` calls the left arrow `ArrowLeft`, and "Alt arrowleft" is
 * not a key anyone has on their keyboard. The arrow itself is, and the config
 * file still says `alt+arrowleft`, which is the name you can type.
 */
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
  /** Indices in the original text that matched, for highlighting. */
  readonly positions: readonly number[]
}

const WORD_CHARACTER = /[a-z0-9]/

/**
 * Case-insensitive subsequence match, scored so the obvious answer comes first.
 *
 * Typing "nn" should put "New note" above "Change vault folder", and typing
 * "note" should not rank a note whose title merely contains those letters
 * scattered about above one that starts with them.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return { score: 0, positions: [] }

  const haystack = text.toLowerCase()
  const positions: number[] = []
  let score = 0
  let from = 0
  let previous = -1

  for (const character of wanted) {
    // Spaces in the query separate words rather than needing to be matched.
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
    // Skipping ahead costs something, but a long gap is not four times worse
    // than a short one.
    score -= Math.min(at - from, 4)

    previous = at
    from = at + 1
  }

  // Break ties toward the shorter label: "New note" over "New note from a
  // template", when both matched equally well.
  return { score: score - Math.floor(haystack.length / 12), positions }
}

/**
 * Whether a hidden item should be shown for what has been typed.
 *
 * Exact, case-insensitive, whitespace-trimmed equality — deliberately not
 * `fuzzyMatch`. Fuzzy is a subsequence match, so a hidden item called
 * "Kismet" would surface on "k", on "is", on "set", and on a fair share of
 * everything else anybody ever types into the palette. Exact means you have
 * to already know, which is the entire point of it being hidden.
 *
 * An item that is not hidden is always shown; this decides nothing about it.
 */
export function revealed(item: OverlayItem, query: string): boolean {
  if (item.hidden !== true) return true
  return query.trim().toLowerCase() === item.label.trim().toLowerCase()
}

export interface Ranked<T> {
  readonly item: T
  readonly positions: readonly number[]
}

/**
 * Filter and order items by how well their label matches.
 *
 * Ties keep their original order, so an empty query leaves the list exactly as
 * it was given.
 */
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

/**
 * What the floating list shows, for each of its three jobs.
 *
 * A pure function rather than a branch inside the component, because a missing
 * branch here is invisible: the overlay opens, accepts typing, and lists
 * nothing. That is exactly what happened, and a component cannot be asked
 * whether it forgot a case.
 */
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

/**
 * Every command's key, as it reads on screen, by command id.
 *
 * Handed to the chrome so that a button's tooltip is a fact rather than a
 * string somebody typed once. The moment keys became rebindable, every
 * hardcoded "(Ctrl N)" in the app became a thing that could quietly be wrong.
 */
export function hotkeyLabels(commands: readonly Command[]): Readonly<Record<string, string>> {
  const labels: Record<string, string> = {}
  for (const command of commands) {
    if (command.hotkey !== undefined) labels[command.id] = formatHotkey(command.hotkey)
  }
  return labels
}

/** "New note (Ctrl N)", or just "New note" when it answers to no key. */
export function labelWithKey(label: string, key: string | undefined): string {
  return key === undefined || key === '' ? label : `${label} (${key})`
}

/* ---- changing what the keys do ------------------------------------------- */

/** The modifiers a binding may carry, in the order they are written. */
const MODIFIERS = ['ctrl', 'shift', 'alt'] as const

/** Keys that mean something on their own, without a modifier to lean on. */
const STANDALONE = /^(escape|f[1-9]|f1[0-2])$/

/**
 * A binding as it is written into the config file.
 *
 * Lowercase and joined with a plus, because a person may well open that file
 * and `ctrl+shift+f` is a thing you can read and type. The plus key itself
 * writes as `ctrl++`, which looks odd and parses back correctly, which is the
 * order those two properties belong in.
 */
export function writeHotkey(hotkey: Hotkey): string {
  const parts: string[] = []
  if (hotkey.ctrl === true) parts.push('ctrl')
  if (hotkey.shift === true) parts.push('shift')
  if (hotkey.alt === true) parts.push('alt')
  parts.push(hotkey.key.toLowerCase())
  return parts.join('+')
}

/** A binding back out of the file, or null if it is not one. */
export function readHotkey(written: string): Hotkey | null {
  const parts = written.trim().toLowerCase().split('+')
  // Nothing at all is not a binding. Worth saying before the next line, which
  // reads an empty tail as the plus key and would otherwise read '' as one.
  if (parts.length === 1 && parts[0] === '') return null

  const last = parts.pop() ?? ''
  // `ctrl++` splits with an empty tail, which is the plus key itself.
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

/**
 * The binding a key press describes, or null if it does not describe one.
 *
 * Holding Ctrl on its own is not a binding, it is the beginning of one, so
 * pressing a modifier while recording changes nothing and waits.
 */
export function hotkeyFromEvent(press: KeyPress): Hotkey | null {
  const key = press.key.toLowerCase()
  if (key === 'control' || key === 'shift' || key === 'alt' || key === 'meta') return null
  if (press.metaKey) return null
  return { key, ctrl: press.ctrlKey, shift: press.shiftKey, alt: press.altKey }
}

/**
 * Is this a binding the app can actually live with?
 *
 * A bare letter would be caught before it reached the note you are typing in,
 * so `n` cannot be a shortcut for anything — the app would eat every n you
 * wrote. Shift alone is no better: shift-a is just A. So a binding needs Ctrl
 * or Alt, unless it is a key that does nothing on its own anyway.
 */
export function isUsableHotkey(hotkey: Hotkey): boolean {
  if (hotkey.ctrl === true || hotkey.alt === true) return true
  return STANDALONE.test(hotkey.key.toLowerCase())
}

/**
 * The commands with your keys on them rather than the ones they ship with.
 *
 * Applied once, here, so that everything downstream — the palette's hints, the
 * window's key handler, the settings table — reads `command.hotkey` and gets
 * the right answer without any of them knowing that overrides exist.
 *
 * An override that cannot be parsed leaves the command unbound rather than
 * falling back to the default: you changed it deliberately, and quietly
 * restoring the old key would be the app disagreeing with the file.
 */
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

/** Do two bindings mean the same press? */
export function sameHotkey(a: Hotkey, b: Hotkey): boolean {
  return (
    a.key.toLowerCase() === b.key.toLowerCase() &&
    (a.ctrl ?? false) === (b.ctrl ?? false) &&
    (a.shift ?? false) === (b.shift ?? false) &&
    (a.alt ?? false) === (b.alt ?? false)
  )
}

/**
 * The command already using this press, if there is one.
 *
 * Refusing a duplicate rather than taking it: two commands on one key means
 * one of them silently stops working, and which one depends on the order they
 * happen to be registered in, which is nobody's idea of a setting.
 */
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
