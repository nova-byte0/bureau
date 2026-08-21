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

export function formatHotkey(hotkey: Hotkey): string {
  const parts: string[] = []
  if (hotkey.ctrl === true) parts.push('Ctrl')
  if (hotkey.shift === true) parts.push('Shift')
  if (hotkey.alt === true) parts.push('Alt')
  parts.push(hotkey.key.length === 1 ? hotkey.key.toUpperCase() : hotkey.key)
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
