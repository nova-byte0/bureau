import type { VaultGraph } from '../shared/types'

export const AREA = 1000

export interface PlacedNode {
  readonly id: string
  readonly label: string
  readonly x: number
  readonly y: number
  readonly degree: number
}

interface Moving {
  readonly id: string
  readonly label: string
  x: number
  y: number
  vx: number
  vy: number
  degree: number
}

const ITERATIONS = 320
const REPULSION = 9000
const SPRING = 0.008
const SPRING_LENGTH = 90
const CENTRING = 0.006
const DAMPING = 0.85
const TOO_CLOSE = 0.01

function start(graph: VaultGraph): Moving[] {
  const count = graph.nodes.length
  return graph.nodes.map((node, i) => {
    const angle = (2 * Math.PI * i) / Math.max(count, 1)
    return {
      id: node.id,
      label: node.label,
      x: AREA / 2 + Math.cos(angle) * (AREA / 3),
      y: AREA / 2 + Math.sin(angle) * (AREA / 3),
      vx: 0,
      vy: 0,
      degree: 0,
    }
  })
}

export function layout(graph: VaultGraph, iterations: number = ITERATIONS): PlacedNode[] {
  const points = start(graph)
  if (points.length === 0) return []

  const byId = new Map(points.map((point) => [point.id, point]))
  const links: { a: Moving; b: Moving }[] = []

  for (const edge of graph.edges) {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    if (a === undefined || b === undefined) continue
    a.degree += 1
    b.degree += 1
    links.push({ a, b })
  }

  for (let step = 0; step < iterations; step += 1) {
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i]
      if (a === undefined) continue

      for (let j = i + 1; j < points.length; j += 1) {
        const b = points[j]
        if (b === undefined) continue

        let dx = b.x - a.x
        let dy = b.y - a.y
        let distance = Math.sqrt(dx * dx + dy * dy)

        if (distance < TOO_CLOSE) {
          dx = ((i % 7) - 3) / 10 + 0.1
          dy = ((j % 5) - 2) / 10 + 0.1
          distance = Math.sqrt(dx * dx + dy * dy)
        }

        const force = REPULSION / (distance * distance)
        const fx = (dx / distance) * force
        const fy = (dy / distance) * force
        a.vx -= fx
        a.vy -= fy
        b.vx += fx
        b.vy += fy
      }
    }

    for (const { a, b } of links) {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const distance = Math.max(Math.sqrt(dx * dx + dy * dy), TOO_CLOSE)
      const force = (distance - SPRING_LENGTH) * SPRING
      const fx = (dx / distance) * force
      const fy = (dy / distance) * force
      a.vx += fx
      a.vy += fy
      b.vx -= fx
      b.vy -= fy
    }

    for (const point of points) {
      point.vx += (AREA / 2 - point.x) * CENTRING
      point.vy += (AREA / 2 - point.y) * CENTRING

      point.vx *= DAMPING
      point.vy *= DAMPING
      point.x += point.vx
      point.y += point.vy
    }
  }

  return points.map((point) => ({
    id: point.id,
    label: point.label,
    x: point.x,
    y: point.y,
    degree: point.degree,
  }))
}

export function boundsOf(placed: readonly PlacedNode[], padding = 60): string {
  if (placed.length === 0) return `0 0 ${String(AREA)} ${String(AREA)}`

  const xs = placed.map((node) => node.x)
  const ys = placed.map((node) => node.y)
  const left = Math.min(...xs) - padding
  const top = Math.min(...ys) - padding
  const width = Math.max(Math.max(...xs) + padding - left, 1)
  const height = Math.max(Math.max(...ys) + padding - top, 1)

  return `${String(left)} ${String(top)} ${String(width)} ${String(height)}`
}
