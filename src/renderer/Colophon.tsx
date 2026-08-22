import type { ReactElement } from 'react'
import icon from '../../resources/bureau-icon.svg'
import type { VaultTally } from '../shared/types'
import { EPIGRAPH, figures } from './colophon-lines'

/**
 * The drawer at the back of the bureau.
 *
 * Reached by typing its name into the palette and no other way — the one
 * deliberate exception to the rule that a mechanism nobody can see is not a
 * feature, and the only place in the app where being hard to find is the
 * point. Everything on it is either a quotation or a number counted from the
 * index a moment ago; it stores nothing and it changes nothing.
 */
export function Colophon({
  tally,
  onClose,
}: {
  readonly tally: VaultTally | null
  readonly onClose: () => void
}): ReactElement {
  return (
    <div className="colophon">
      <figure className="epigraph">
        <div className="epigraph__page epigraph__page--verso">
          <blockquote className="epigraph__quote">{EPIGRAPH.text}</blockquote>
        </div>
        {/* The facing page is the caption, and `figcaption` must be a child of
            `figure` itself rather than of anything nested inside it. */}
        <figcaption className="epigraph__page epigraph__page--recto">
          {/* A printer's ornament: a rule, a diamond, a rule. Purely a mark. */}
          <span className="epigraph__ornament" aria-hidden="true" />
          <span className="epigraph__said">{EPIGRAPH.said}</span>
          <span className="epigraph__where">{EPIGRAPH.source}</span>
        </figcaption>
      </figure>

      <div className="colophon__mark">
        <img className="colophon__icon" src={icon} alt="" />
        <p className="colophon__line">
          Bureau. You dump; it organises.
          {tally === null ? '' : ' So far it has been given:'}
        </p>
      </div>

      {tally !== null && (
        <dl className="colophon__figures">
          {figures(tally).map((figure) => (
            <div className="colophon__figure" key={figure.id}>
              <dt className="colophon__value">{figure.value}</dt>
              <dd className="colophon__label">{figure.label}</dd>
            </div>
          ))}
        </dl>
      )}

      <button type="button" className="button colophon__close" onClick={onClose}>
        Close the drawer
      </button>
    </div>
  )
}
