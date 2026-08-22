import type { ReactElement } from 'react'
import type { Flag } from '../../shared/types'

/**
 * What the app noticed, which nobody typed.
 *
 * The first thing in Bureau with an opinion, and it lives here rather than on
 * a screen of its own because a brief you have to go and open is a brief you
 * stop opening. This column was already on screen and mostly empty.
 *
 * Every line is arithmetic and says so in its own words: how many days, how
 * many notes. That is deliberate and it is the whole safety mechanism — when
 * one of these is wrong you can see which count is wrong, argue with it, and
 * keep reading the next one. A sentence with no number behind it would be a
 * thing you believe once and then ignore.
 *
 * Nothing is said when nothing is worth saying. A vault in good order shows an
 * empty panel, not three rows of reassurance.
 */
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
          // Pulled out so the null check narrows inside the handler too. A
          // name nobody has written has no file to open, and that is the only
          // reason either of these is ever null.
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
