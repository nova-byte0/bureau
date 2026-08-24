import type { ReactElement } from 'react'
import type { Flag } from '../../shared/types'

export function Noticed({
  flags,
  onOpen,
}: {
  readonly flags: readonly Flag[]
  readonly onOpen: (path: string, line: number) => void
}): ReactElement | null {
  if (flags.length === 0) return null

  return (
    <section className="panel__section">
      <h2 className="panel__heading">Worth noticing</h2>

      <ul className="panel__list">
        {flags.map((flag) => {
          const { path, line } = flag
          return (
            <li key={flag.id}>
              {path === null || line === null ? (
                <p className="flag flag--inert">{flag.text}</p>
              ) : (
                <button
                  type="button"
                  className="flag"
                  onClick={() => {
                    onOpen(path, line)
                  }}
                >
                  {flag.text}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
