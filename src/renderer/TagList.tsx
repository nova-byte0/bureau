import type { ReactElement } from 'react'
import type { TagCount } from '../shared/types'

/**
 * Every tag in the vault, most used first.
 *
 * Nothing here was created. A tag exists because you wrote one in a note, and
 * stops existing when you stop writing it — there is nothing to rename, delete
 * or keep in step, because this is read back out of the notes every time.
 */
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
