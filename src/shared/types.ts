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
}

/**
 * Exactly the messages the window may send to the main process.
 *
 * This list is the whole attack surface. If it starts growing quickly,
 * something is being done in the window that belongs in main.
 */
export interface BureauApi {
  readonly getConfig: () => Promise<AppConfig>
}
