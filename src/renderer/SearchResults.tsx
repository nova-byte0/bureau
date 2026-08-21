import type { ReactElement } from 'react'
import type { SearchResult } from '../shared/types'

/**
 * Search results, in context.
 *
 * The line is what makes the result useful: a list of note names tells you
 * where a word appears, and a list of lines tells you whether you wanted it.
 * Clicking a line opens the note at that line rather than at the top.
 */
export function SearchResults({
  query,
  results,
  onOpen,
}: {
  readonly query: string
  readonly results: readonly SearchResult[]
  readonly onOpen: (path: string, line: number) => void
}): ReactElement {
  if (query.trim() === '') {
    return <p className="sidebar__empty">Type to search every note.</p>
  }
  if (results.length === 0) {
    return <p className="sidebar__empty">Nothing matches “{query}”.</p>
  }

  return (
    <ul className="results">
      {results.map((result) => (
        <li key={result.path} className="result">
          <button
            type="button"
            className="result__note"
            title={result.relativePath}
            onClick={() => {
              onOpen(result.path, result.hits[0]?.line ?? 1)
            }}
          >
            {result.title}
          </button>

          {result.hits.map((hit) => (
            <button
              key={hit.line}
              type="button"
              className="result__hit"
              onClick={() => {
                onOpen(result.path, hit.line)
              }}
            >
              <span className="result__line">{hit.line}</span>
              <span className="result__text">
                {hit.text.slice(0, hit.from)}
                <mark className="result__match">{hit.text.slice(hit.from, hit.to)}</mark>
                {hit.text.slice(hit.to)}
              </span>
            </button>
          ))}
        </li>
      ))}
    </ul>
  )
}
