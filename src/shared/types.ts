/**
 * The vocabulary both processes agree on.
 *
 * This file imports nothing, and must keep importing nothing. It is the one
 * place where a change to the shape of something becomes a compile error on
 * both sides of the bridge rather than a mismatch discovered at runtime.
 */

/** Where the window was last time, so it opens there again. */
export interface WindowBounds {
  readonly width: number
  readonly height: number
  /** Null until the window has been placed once. */
  readonly x: number | null
  readonly y: number | null
}

/**
 * Machine-specific settings, kept in a small JSON file in Electron's userData.
 * Never notes, and never anything you would miss if this file were deleted.
 */
export interface AppConfig {
  /** Null until a vault has been chosen. */
  readonly vaultPath: string | null
  readonly windowBounds: WindowBounds
  readonly sidebarVisible: boolean
}

/**
 * A note as the window needs to know about it.
 *
 * The title is the filename for now. Once the parser lands it will come from
 * frontmatter or the first heading, and only fall back to the filename.
 */
export interface VaultNote {
  /** Absolute, and the only thing main will accept when asked to open one. */
  readonly path: string
  /** Vault-relative, forward slashes on every platform, for display and sorting. */
  readonly relativePath: string
  readonly title: string
}

/** A `[[wikilink]]`, as written, before anything knows whether it resolves. */
export interface WikiLink {
  /** The name as written: `Weekly review`, or `projects/Weekly review`. */
  readonly target: string
  /** The `#Heading` part without its hash, or null. */
  readonly heading: string | null
  /** The `|shown text` part, or null. */
  readonly alias: string | null
  /** 1-based, so it matches the line number an editor would show. */
  readonly line: number
}

/** A `- [ ]` or `- [x]` line found in ordinary prose, not a task object. */
export interface Task {
  readonly text: string
  readonly done: boolean
  readonly line: number
}

export interface Heading {
  /** 1 through 6. */
  readonly level: number
  readonly text: string
  readonly line: number
}

/** Everything a single pass over a note's text can tell us about it. */
export interface ParsedNote {
  readonly title: string
  readonly frontmatter: Record<string, unknown> | null
  readonly headings: readonly Heading[]
  readonly links: readonly WikiLink[]
  readonly tasks: readonly Task[]
  readonly tags: readonly string[]
}

/** What the main process reports when the vault changed underneath us. */
export interface VaultChange {
  /** The whole list, already sorted. Simpler than patching it in the window. */
  readonly notes: readonly VaultNote[]
  /** Notes that appeared or were edited on disk. */
  readonly touched: readonly string[]
  /** Notes that are gone. */
  readonly removed: readonly string[]
}

/**
 * Exactly the messages the window may send to the main process.
 *
 * This list is the whole attack surface. Note what is missing: there is no
 * "use this folder" that takes a path. The window can accept the suggestion or
 * open a picker, but it cannot name a directory for main to create.
 */
export interface BureauApi {
  readonly getConfig: () => Promise<AppConfig>
  readonly getSuggestedVault: () => Promise<string>
  readonly acceptSuggestedVault: () => Promise<AppConfig>
  readonly chooseVault: () => Promise<AppConfig>
  readonly listNotes: () => Promise<readonly VaultNote[]>
  readonly setSidebarVisible: (visible: boolean) => Promise<void>
  /** Null when the note cannot be read, or is not inside the vault. */
  readonly readNote: (path: string) => Promise<string | null>
  /** False when the write was refused or failed. Never throws at the window. */
  readonly writeNote: (path: string, text: string) => Promise<boolean>
  /**
   * Make an empty note under a name nothing else is using, and return it.
   * No name is asked for: the note titles itself once you write a heading.
   */
  readonly createNote: () => Promise<VaultNote | null>
  /**
   * Rename a note's file. Main turns the title into a safe filename, so the
   * window names a note, never a path. Null when refused.
   */
  readonly renameNote: (path: string, title: string) => Promise<VaultNote | null>
  /** Hand a link to the OS browser. Main refuses anything but http and https. */
  readonly openExternal: (url: string) => void
  /** Subscribe to vault changes. Returns the function that unsubscribes. */
  readonly onVaultChanged: (listener: (change: VaultChange) => void) => () => void
  /**
   * Main asks the window to write anything outstanding before the app quits.
   * The window must answer with reportFlushed, or the quit waits and gives up.
   */
  readonly onFlushRequested: (listener: () => void) => () => void
  readonly reportFlushed: () => void
}
