import { describe, expect, it } from 'vitest'
import type { Trail } from './history'
import { EMPTY_TRAIL, canStep, currentPath, stepTo, visit } from './history'

const ALL = (): boolean => true
const NONE = (): boolean => false
const trailOf = (paths: readonly string[], at: number): Trail => ({ paths, at })
const walk = (paths: readonly string[]): Trail => paths.reduce(visit, EMPTY_TRAIL)

describe('recording where you have been', () => {
  it('starts empty, pointing at nothing', () => {
    expect(currentPath(EMPTY_TRAIL)).toBeNull()
    expect(EMPTY_TRAIL.at).toBe(-1)
  })

  it('remembers each note in the order they were opened', () => {
    const trail = walk(['A', 'B', 'C'])
    expect(trail.paths).toEqual(['A', 'B', 'C'])
    expect(currentPath(trail)).toBe('C')
  })

  it('does not record arriving where you already are', () => {
    const trail = walk(['A', 'B'])
    expect(visit(trail, 'B')).toBe(trail)
  })

  it('does record returning to a note you left', () => {
    // Not the same as re-opening the note you are in: you went away and came
    // back, and back should take you to where you were in between.
    const trail = walk(['A', 'B', 'A'])
    expect(trail.paths).toEqual(['A', 'B', 'A'])
  })
})

describe('going somewhere new from the middle', () => {
  it('throws away what was in front of the finger', () => {
    const stepped = stepTo(walk(['A', 'B', 'C']), -1, ALL)
    expect(stepped).not.toBeNull()
    const trail = visit(stepped as Trail, 'D')
    expect(trail.paths).toEqual(['A', 'B', 'D'])
    expect(currentPath(trail)).toBe('D')
  })

  it('leaves nothing to go forward to afterwards', () => {
    const stepped = stepTo(walk(['A', 'B', 'C']), -1, ALL)
    const trail = visit(stepped as Trail, 'D')
    expect(canStep(trail, 1, ALL)).toBe(false)
  })
})

describe('stepping', () => {
  it('goes back one, and forward again to where it was', () => {
    const trail = walk(['A', 'B', 'C'])
    const back = stepTo(trail, -1, ALL)
    expect(currentPath(back as Trail)).toBe('B')
    expect(currentPath(stepTo(back as Trail, 1, ALL) as Trail)).toBe('C')
  })

  it('is null at either end', () => {
    const trail = walk(['A', 'B'])
    expect(stepTo(trail, 1, ALL)).toBeNull()
    const start = stepTo(trail, -1, ALL)
    expect(stepTo(start as Trail, -1, ALL)).toBeNull()
  })

  it('is null from an empty trail in both directions', () => {
    expect(stepTo(EMPTY_TRAIL, -1, ALL)).toBeNull()
    expect(stepTo(EMPTY_TRAIL, 1, ALL)).toBeNull()
  })

  it('keeps the trail itself: stepping is a finger, not an edit', () => {
    const trail = walk(['A', 'B', 'C'])
    expect((stepTo(trail, -1, ALL) as Trail).paths).toEqual(trail.paths)
  })
})

describe('notes deleted since you were there', () => {
  const gone = (missing: string) => (path: string) => path !== missing

  it('steps over one that is no longer in the vault', () => {
    const trail = walk(['A', 'B', 'C'])
    expect(currentPath(stepTo(trail, -1, gone('B')) as Trail)).toBe('A')
  })

  it('says there is nowhere to go when everything behind is gone', () => {
    const trail = walk(['A', 'B'])
    expect(stepTo(trail, -1, NONE)).toBeNull()
    expect(canStep(trail, -1, NONE)).toBe(false)
  })

  it('leaves the deleted note in the trail rather than pruning it', () => {
    // The trail is a record of where you went. A note that comes back — undone
    // in the Recycle Bin, or rewritten under the same name — is reachable again
    // without the trail having quietly rewritten your history in the meantime.
    const trail = walk(['A', 'B', 'C'])
    const back = stepTo(trail, -1, gone('B')) as Trail
    expect(back.paths).toEqual(['A', 'B', 'C'])
    expect(currentPath(stepTo(back, 1, ALL) as Trail)).toBe('B')
  })

  it('steps over several in a row', () => {
    const trail = walk(['A', 'B', 'C', 'D'])
    const exists = (path: string): boolean => path !== 'B' && path !== 'C'
    expect(currentPath(stepTo(trail, -1, exists) as Trail)).toBe('A')
  })
})

describe('what the buttons show', () => {
  it('agrees with what stepping actually does, in both directions', () => {
    const trail = trailOf(['A', 'B', 'C'], 1)
    for (const direction of [-1, 1] as const) {
      for (const exists of [ALL, NONE]) {
        expect(canStep(trail, direction, exists)).toBe(stepTo(trail, direction, exists) !== null)
      }
    }
  })

  it('is dead on both sides before anything has been opened', () => {
    expect(canStep(EMPTY_TRAIL, -1, ALL)).toBe(false)
    expect(canStep(EMPTY_TRAIL, 1, ALL)).toBe(false)
  })

  it('is dead forward and live back in the ordinary case', () => {
    const trail = walk(['A', 'B'])
    expect(canStep(trail, -1, ALL)).toBe(true)
    expect(canStep(trail, 1, ALL)).toBe(false)
  })
})
