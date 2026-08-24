export interface Trail {
  readonly paths: readonly string[]
  readonly at: number
}

export const EMPTY_TRAIL: Trail = { paths: [], at: -1 }

export function currentPath(trail: Trail): string | null {
  return trail.paths[trail.at] ?? null
}

export function visit(trail: Trail, path: string): Trail {
  if (currentPath(trail) === path) return trail
  const kept = trail.paths.slice(0, trail.at + 1)
  return { paths: [...kept, path], at: kept.length }
}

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

export function canStep(
  trail: Trail,
  direction: -1 | 1,
  exists: (path: string) => boolean,
): boolean {
  return stepTo(trail, direction, exists) !== null
}
