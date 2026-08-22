import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import type { OverlayItem } from '../commands'
import { rank, revealed } from '../commands'

/**
 * The floating list that steals the keyboard.
 *
 * One component, two uses: the palette gives it commands, the switcher gives it
 * note titles. They are the same interaction — type, filter, arrow, Enter — so
 * they are the same component rather than two that drift apart.
 */

/** The label with the matched characters marked, so you can see why it matched. */
function Highlighted({
  text,
  positions,
}: {
  readonly text: string
  readonly positions: readonly number[]
}): ReactElement {
  if (positions.length === 0) return <>{text}</>

  const matched = new Set(positions)
  const runs: { readonly text: string; readonly hit: boolean }[] = []

  for (let i = 0; i < text.length; i += 1) {
    const hit = matched.has(i)
    const last = runs[runs.length - 1]
    if (last !== undefined && last.hit === hit) {
      runs[runs.length - 1] = { text: last.text + (text[i] ?? ''), hit }
    } else {
      runs.push({ text: text[i] ?? '', hit })
    }
  }

  return (
    <>
      {runs.map((run, index) =>
        run.hit ? (
          <mark key={index} className="overlay__hit">
            {run.text}
          </mark>
        ) : (
          <span key={index}>{run.text}</span>
        ),
      )}
    </>
  )
}

export type { OverlayItem }

export function Overlay({
  placeholder,
  items,
  emptyMessage,
  onPick,
  onClose,
  onQuery,
}: {
  readonly placeholder: string
  readonly items: readonly OverlayItem[]
  readonly emptyMessage: string
  readonly onPick: (id: string) => void
  readonly onClose: () => void
  /**
   * Given, the query is reported rather than used to filter: the items are
   * already the answer to it. The palette and switcher filter what they were
   * handed; search asks main and is handed the result.
   */
  readonly onQuery?: (query: string) => void
}): ReactElement {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLUListElement | null>(null)

  const matches = useMemo(
    () =>
      onQuery === undefined
        ? rank(
            // A hidden item is not in the list until it is asked for by name.
            // The rule is `revealed`, tested there; nothing is decided here.
            items.filter((item) => revealed(item, query)),
            query,
            (item) => item.label,
          )
        : items.map((item) => ({ item, positions: [] as readonly number[] })),
    [items, query, onQuery],
  )

  // Clamped at render rather than corrected in an effect, so the list can never
  // paint with a selection that is off the end of it.
  const index = Math.min(active, Math.max(matches.length - 1, 0))

  useEffect(() => {
    input.current?.focus()
  }, [])

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const handleKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive(Math.min(index + 1, matches.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive(Math.max(index - 1, 0))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const picked = matches[index]
      if (picked !== undefined) onPick(picked.item.id)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  return (
    <div
      className="overlay-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="overlay" role="dialog" aria-modal="true" aria-label={placeholder}>
        <input
          ref={input}
          className="overlay__input"
          type="text"
          value={query}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-controls="overlay-results"
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
            onQuery?.(event.target.value)
          }}
          onKeyDown={handleKey}
        />

        {matches.length === 0 ? (
          <p className="overlay__empty">{emptyMessage}</p>
        ) : (
          <ul id="overlay-results" className="overlay__results" role="listbox" ref={list}>
            {matches.map((match, position) => (
              <li key={match.item.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={position === index}
                  className={
                    position === index ? 'overlay__row overlay__row--active' : 'overlay__row'
                  }
                  onMouseMove={() => {
                    if (position !== index) setActive(position)
                  }}
                  onClick={() => {
                    onPick(match.item.id)
                  }}
                >
                  <span className="overlay__label">
                    <Highlighted text={match.item.label} positions={match.positions} />
                  </span>
                  {match.item.hint !== undefined && (
                    <span className="overlay__hint">{match.item.hint}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
