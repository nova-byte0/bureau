import type { ReactElement } from 'react'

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
