import { useState } from 'react'
import type { ReactElement } from 'react'
import type { KeyRow, SettingControl, SettingGroup, SettingRow } from './settings-rows'

/**
 * The settings screen: a list of groups, drawn from `settings-rows.ts`.
 *
 * This file knows about five kinds of control and nothing at all about what
 * any particular setting means. Adding a setting does not come here; adding a
 * *kind* of setting does, which is rare and ought to be.
 *
 * It takes over the main area like Today, Mail and the graph, because it is a
 * screen about the app rather than about the note you are reading.
 */
export function Settings({
  groups,
  recording,
  onRecord,
  onCancelRecording,
  refused,
}: {
  readonly groups: readonly SettingGroup[]
  /** The command whose key is being listened for, if any. */
  readonly recording: string | null
  readonly onRecord: (commandId: string) => void
  readonly onCancelRecording: () => void
  /** Why the last key press was not taken, in words. */
  readonly refused: string | null
}): ReactElement {
  return (
    <section className="screen settings">
      <header className="screen__head">
        <div>
          <h1 className="screen__date">Settings</h1>
          <p className="screen__summary">
            Kept in a plain JSON file you can read, and edit by hand if you would rather.
          </p>
        </div>
      </header>

      {groups.map((group) => (
        <section key={group.id} className="settings__group">
          <h2 className="screen__heading">{group.title}</h2>
          {group.rows.map((row) => (
            <SettingLine
              key={row.id}
              row={row}
              recording={recording}
              onRecord={onRecord}
              onCancelRecording={onCancelRecording}
              refused={refused}
            />
          ))}
        </section>
      ))}
    </section>
  )
}

function SettingLine({
  row,
  recording,
  onRecord,
  onCancelRecording,
  refused,
}: {
  readonly row: SettingRow
  readonly recording: string | null
  readonly onRecord: (commandId: string) => void
  readonly onCancelRecording: () => void
  readonly refused: string | null
}): ReactElement {
  // The shortcut table is a row that is really a section, so it gets the width
  // rather than being squeezed into the right-hand column with the toggles.
  if (row.control.kind === 'keys') {
    return (
      <div className="settings__row settings__row--wide">
        <div className="settings__what">
          <span className="settings__label">{row.label}</span>
          {row.hint !== undefined && <span className="settings__hint">{row.hint}</span>}
        </div>
        <KeyTable
          rows={row.control.rows}
          recording={recording}
          onRecord={onRecord}
          onCancelRecording={onCancelRecording}
          refused={refused}
        />
      </div>
    )
  }

  return (
    <div className="settings__row">
      <div className="settings__what">
        <span className="settings__label">{row.label}</span>
        {row.hint !== undefined && <span className="settings__hint">{row.hint}</span>}
      </div>
      <div className="settings__control">
        <Control control={row.control} />
      </div>
    </div>
  )
}

function Control({ control }: { readonly control: SettingControl }): ReactElement | null {
  if (control.kind === 'choice') {
    return (
      <div className="settings__choice" role="group">
        {control.options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={
              option.value === control.value
                ? 'settings__pick settings__pick--on'
                : 'settings__pick'
            }
            aria-pressed={option.value === control.value}
            onClick={() => {
              control.onChoose(option.value)
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
    )
  }

  if (control.kind === 'action') {
    return (
      <button
        type="button"
        className={control.undoes === true ? 'button button--quiet' : 'button'}
        onClick={control.onRun}
      >
        {control.label}
      </button>
    )
  }

  if (control.kind === 'text') {
    return <TextControl control={control} />
  }

  // A fact. Monospaced, because most of them are paths and a path you cannot
  // read character by character is a path you cannot check.
  //
  // The key table never reaches here: it is a row that is really a section and
  // is drawn at full width above, which the type system can be told but the
  // narrowing cannot see from inside this function.
  if (control.kind === 'fact') return <span className="settings__fact">{control.value}</span>
  return null
}

/**
 * A line of text, committed when you leave it rather than on every keystroke.
 *
 * Saving per keystroke would write the config file thirty times a sentence and
 * would leave a half-typed client id in it after every one of them.
 */
function TextControl({
  control,
}: {
  readonly control: Extract<SettingControl, { kind: 'text' }>
}): ReactElement {
  const [draft, setDraft] = useState(control.value)

  return (
    <input
      className="settings__text"
      type={control.secret === true ? 'password' : 'text'}
      value={draft}
      placeholder={control.placeholder}
      spellCheck={false}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={() => {
        if (draft !== control.value) control.onCommit(draft)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') setDraft(control.value)
      }}
    />
  )
}

function KeyTable({
  rows,
  recording,
  onRecord,
  onCancelRecording,
  refused,
}: {
  readonly rows: readonly KeyRow[]
  readonly recording: string | null
  readonly onRecord: (commandId: string) => void
  readonly onCancelRecording: () => void
  readonly refused: string | null
}): ReactElement {
  return (
    <ul className="keys">
      {rows.map((row) => {
        const listening = recording === row.id
        return (
          <li key={row.id} className="keys__row">
            <span className="keys__label">{row.label}</span>
            <button
              type="button"
              className={
                listening
                  ? 'keys__key keys__key--listening'
                  : row.changed
                    ? 'keys__key keys__key--changed'
                    : 'keys__key'
              }
              title={
                listening
                  ? 'Press the keys you want. Escape to leave it alone.'
                  : 'Click to record a new shortcut'
              }
              onClick={() => {
                if (listening) onCancelRecording()
                else onRecord(row.id)
              }}
            >
              {listening ? 'Press a key…' : row.written === '' ? 'Not bound' : row.written}
            </button>
            {listening && refused !== null && <span className="keys__refused">{refused}</span>}
          </li>
        )
      })}
    </ul>
  )
}
