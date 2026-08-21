import type { ReactElement } from 'react'
import icon from '../../resources/bureau-icon.svg'

/**
 * First run. A suggestion with one button, not an empty picker — capture
 * everything cannot begin with a filesystem decision.
 */
export function FirstRun({
  suggested,
  onAccept,
  onChoose,
}: {
  readonly suggested: string | null
  readonly onAccept: () => void
  readonly onChoose: () => void
}): ReactElement {
  return (
    <main className="shell">
      <img className="mark" src={icon} alt="" />
      <h1 className="wordmark">Bureau</h1>
      <p className="tagline">You dump; it organises.</p>
      <div className="first-run">
        <p className="first-run__lead">Your notes will be markdown files in a folder you own.</p>
        <p className="first-run__path">
          <code>{suggested ?? '…'}</code>
        </p>
        <div className="first-run__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={onAccept}
            disabled={suggested === null}
          >
            Use this folder
          </button>
          <button type="button" className="button" onClick={onChoose}>
            Choose another…
          </button>
        </div>
      </div>
    </main>
  )
}
