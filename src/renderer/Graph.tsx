import { useMemo } from 'react'
import type { ReactElement } from 'react'
import type { VaultGraph } from '../shared/types'
import { boundsOf, layout } from './graph-layout'

/**
 * The vault as a picture.
 *
 * The first thing in the app that takes over the main area instead of sitting
 * beside the editor. It is not a panel — it is not about the note you are
 * looking at — and it is not an overlay, because you look at it rather than
 * reach through it.
 *
 * Notes with more links are drawn larger, which is the only judgement the view
 * makes: what you have written about most is what stands out.
 */
export function Graph({
  graph,
  selected,
  onOpen,
}: {
  readonly graph: VaultGraph
  readonly selected: string | null
  readonly onOpen: (path: string) => void
}): ReactElement {
  // Laying out is the expensive part, and it only changes when the vault does.
  const placed = useMemo(() => layout(graph), [graph])
  const positions = useMemo(() => new Map(placed.map((node) => [node.id, node])), [placed])
  const viewBox = useMemo(() => boundsOf(placed), [placed])

  if (placed.length === 0) {
    return (
      <div className="graph graph--empty">
        <p className="status">Nothing to draw yet. Write a note, then link to another.</p>
      </div>
    )
  }

  return (
    <div className="graph">
      <svg
        className="graph__canvas"
        viewBox={viewBox}
        role="img"
        aria-label="Notes and their links"
      >
        <g className="graph__edges">
          {graph.edges.map((edge) => {
            const from = positions.get(edge.from)
            const to = positions.get(edge.to)
            if (from === undefined || to === undefined) return null
            return (
              <line
                key={`${edge.from}->${edge.to}`}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                className="graph__edge"
              />
            )
          })}
        </g>

        {placed.map((node) => (
          <g
            key={node.id}
            className={node.id === selected ? 'graph__node graph__node--open' : 'graph__node'}
            onClick={() => {
              onOpen(node.id)
            }}
            role="button"
            tabIndex={0}
            aria-label={node.label}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen(node.id)
              }
            }}
          >
            <circle cx={node.x} cy={node.y} r={6 + Math.min(node.degree, 8) * 1.6} />
            <text x={node.x} y={node.y - 12 - Math.min(node.degree, 8)} textAnchor="middle">
              {node.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}
