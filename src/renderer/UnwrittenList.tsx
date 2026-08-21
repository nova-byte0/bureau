import type { ReactElement } from 'react'

/**
 * Notes you meant to write.
 *
 * Every name that has been linked to and never written. This is not a list of
 * broken links to go and fix — writing `[[Quarterly plan]]` before that note
 * exists is how you plan to write it, and this is the pile of plans. Clicking
 * one writes it and opens it, exactly as clicking the link would.
 */
export function UnwrittenList({
  targets,
  onWrite,
}: {
  readonly targets: readonly string[]
  readonly onWrite: (target: string) => void
}): ReactElement {
  if (targets.length === 0) {
    return <p className="sidebar__empty">Nothing is waiting to be written.</p>
  }

  return (
    <ul className="note-list">
      {targets.map((target) => (
        <li key={target}>
          <button
            type="button"
            className="note note--unwritten"
            title={`Write “${target}”`}
            onClick={() => {
              onWrite(target)
            }}
          >
            <span className="note__title">{target}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
