import type { ReactElement } from 'react'
import type { TagCount } from '../shared/types'

export function TagList({
  tags,
  onPick,
}: {
  readonly tags: readonly TagCount[]
  readonly onPick: (tag: string) => void
}): ReactElement {
  if (tags.length === 0) {
    return <p className="sidebar__empty">No tags yet. Write #one in a note.</p>
  }

  return (
    <ul className="tags">
      {tags.map((entry) => (
        <li key={entry.tag}>
          <button
            type="button"
            className="tag"
            onClick={() => {
              onPick(entry.tag)
            }}
          >
            <span className="tag__name">#{entry.tag}</span>
            <span className="tag__count">{entry.count}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
