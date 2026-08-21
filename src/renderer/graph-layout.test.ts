import { describe, expect, it } from 'vitest'
import type { VaultGraph } from '../shared/types'
import { boundsOf, layout } from './graph-layout'

function graphOf(nodeCount: number, edges: readonly [number, number][] = []): VaultGraph {
  return {
    nodes: Array.from({ length: nodeCount }, (_unused, i) => ({
      id: `n${String(i)}`,
      label: `Note ${String(i)}`,
    })),
    edges: edges.map(([from, to]) => ({ from: `n${String(from)}`, to: `n${String(to)}` })),
  }
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function placedById(graph: VaultGraph): Map<string, { x: number; y: number; degree: number }> {
  return new Map(layout(graph).map((node) => [node.id, node]))
}

describe('laying the graph out', () => {
  it('places every note', () => {
    expect(layout(graphOf(5))).toHaveLength(5)
  })

  it('keeps the label with the note', () => {
    expect(layout(graphOf(1))[0]?.label).toBe('Note 0')
  })

  it('is empty for an empty graph', () => {
    expect(layout({ nodes: [], edges: [] })).toEqual([])
  })

  it('lays the same vault out the same way twice', () => {
    // A graph that rearranges itself every time you open it has to be re-read
    // every time you open it.
    const graph = graphOf(8, [
      [0, 1],
      [1, 2],
      [3, 4],
    ])
    expect(layout(graph)).toEqual(layout(graph))
  })

  it('never produces a position that is not a number', () => {
    const graph = graphOf(12, [
      [0, 1],
      [0, 2],
      [0, 3],
      [4, 5],
    ])
    for (const node of layout(graph)) {
      expect(Number.isFinite(node.x)).toBe(true)
      expect(Number.isFinite(node.y)).toBe(true)
    }
  })

  it('separates notes that started on top of each other', () => {
    // One node lands exactly at the centre of the circle; with two, both sit
    // opposite. The degenerate case is a single node repeated.
    const placed = layout(graphOf(2))
    expect(distance(placed[0] ?? { x: 0, y: 0 }, placed[1] ?? { x: 0, y: 0 })).toBeGreaterThan(1)
  })

  it('pulls linked notes closer than unlinked ones', () => {
    const graph = graphOf(4, [[0, 1]])
    const placed = placedById(graph)
    const linked = distance(placed.get('n0') ?? { x: 0, y: 0 }, placed.get('n1') ?? { x: 0, y: 0 })
    const loose = distance(placed.get('n2') ?? { x: 0, y: 0 }, placed.get('n3') ?? { x: 0, y: 0 })
    expect(linked).toBeLessThan(loose)
  })

  it('counts the links touching each note', () => {
    const placed = placedById(
      graphOf(3, [
        [0, 1],
        [0, 2],
      ]),
    )
    expect(placed.get('n0')?.degree).toBe(2)
    expect(placed.get('n1')?.degree).toBe(1)
  })

  it('ignores an edge naming a note that is not there', () => {
    const graph: VaultGraph = {
      nodes: [{ id: 'n0', label: 'One' }],
      edges: [{ from: 'n0', to: 'missing' }],
    }
    expect(() => layout(graph)).not.toThrow()
    expect(layout(graph)[0]?.degree).toBe(0)
  })

  it('settles rather than flying apart', () => {
    // A ring, run long: everything should stay within a sane distance of the
    // middle rather than accelerating outward forever.
    const ring: [number, number][] = Array.from({ length: 10 }, (_unused, i) => [i, (i + 1) % 10])
    for (const node of layout(graphOf(10, ring))) {
      expect(distance(node, { x: 500, y: 500 })).toBeLessThan(2000)
    }
  })
})

describe('the box it occupies', () => {
  it('is the default square when there is nothing to draw', () => {
    expect(boundsOf([])).toBe('0 0 1000 1000')
  })

  it('surrounds the notes with room for their labels', () => {
    const placed = [
      { id: 'a', label: 'a', x: 100, y: 200, degree: 0 },
      { id: 'b', label: 'b', x: 300, y: 400, degree: 0 },
    ]
    expect(boundsOf(placed, 50)).toBe('50 150 300 300')
  })

  it('never gives a box with no area', () => {
    const single = [{ id: 'a', label: 'a', x: 10, y: 10, degree: 0 }]
    const [, , width, height] = boundsOf(single, 0).split(' ').map(Number)
    expect(width).toBeGreaterThan(0)
    expect(height).toBeGreaterThan(0)
  })
})
