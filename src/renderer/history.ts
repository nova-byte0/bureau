/**
 * Where you have been, and how to go back there.
 *
 * A trail of note paths and a finger pointing at one of them. Going somewhere
 * new from the middle of the trail throws away everything in front of the
 * finger, which is what every back button in the world does and the only part
 * of this that is not obvious: the forward branch you were on stopped being
 * where you are going the moment you went somewhere else.
 *
 * Written once before and deleted rather than committed, because it was never
 * wired to a button and a mechanism nobody can see is not a feature. It is
 * cheaper this time: every route into a note goes through one function now, so
 * there is one place that records a visit rather than six that must remember
 * to.
 *
 * Paths rather than notes, because a note is a value that goes stale — renamed,
 * retitled, deleted — and a path is the thing the app opens anyway. A note that
 * has since been deleted is stepped over rather than pruned, so the trail keeps
 * the shape your visits actually had.
 */

export interface Trail {
  readonly paths: readonly string[]
  /** Index into `paths`, or -1 when nothing has been visited yet. */
  readonly at: number
}

export const EMPTY_TRAIL: Trail = { paths: [], at: -1 }

/** The note the finger is on, or null before anything has been opened. */
export function currentPath(trail: Trail): string | null {
  return trail.paths[trail.at] ?? null
}

/**
 * Record arriving at a note.
 *
 * Arriving where you already are changes nothing — which is what makes going
 * back safe: stepping the finger and then opening the note it landed on would
 * otherwise record the step as a new visit and destroy the forward branch on
 * the way. Idempotent here rather than suppressed at the call site, so there
 * is no flag to forget to pass.
 */
export function visit(trail: Trail, path: string): Trail {
  if (currentPath(trail) === path) return trail
  const kept = trail.paths.slice(0, trail.at + 1)
  return { paths: [...kept, path], at: kept.length }
}

/**
 * Move the finger, skipping notes that are no longer there.
 *
 * Null means there is nowhere to go — the end of the trail, or nothing but
 * deleted notes between here and it. `exists` is asked rather than assumed
 * because the vault changes underneath this: a note deleted while it is three
 * steps back must not be somewhere the back button claims to be able to reach.
 */
export function stepTo(
  trail: Trail,
  direction: -1 | 1,
  exists: (path: string) => boolean,
): Trail | null {
  for (let at = trail.at + direction; at >= 0 && at < trail.paths.length; at += direction) {
    const path = trail.paths[at]
    if (path !== undefined && exists(path)) return { paths: trail.paths, at }
  }
  return null
}

/** Whether the button should be live. The same walk, so it cannot disagree with it. */
export function canStep(
  trail: Trail,
  direction: -1 | 1,
  exists: (path: string) => boolean,
): boolean {
  return stepTo(trail, direction, exists) !== null
}
