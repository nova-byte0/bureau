/**
 * What the settings screen holds, decided here rather than inside the view.
 *
 * The same idea as `commands.ts`, and for the same reason: a settings screen
 * is a list that grows for the rest of the app's life, and a screen written as
 * JSX grows by editing markup in the middle of other markup until nobody can
 * see what is in it. Here a setting is a value in a list. Adding one is adding
 * an entry; taking one out is deleting it; and what the screen contains can be
 * asked a question by a test.
 *
 * The controls are deliberately few. Every setting so far is one of: pick from
 * a handful of options, press a button, type a line, be told a fact, or change
 * a key. When something genuinely does not fit, the honest move is to add a
 * control kind here rather than to smuggle a component into a row.
 */

import type { Command } from './commands'
import { formatHotkey } from './commands'
import type { AppPaths, GoogleStatus, Theme } from '../shared/types'

/** One of a small number of ways a setting can be changed, or not changed. */
export type SettingControl =
  /** Pick one of a handful. Radio buttons, not a dropdown: they are all worth seeing. */
  | {
      readonly kind: 'choice'
      readonly value: string
      readonly options: readonly { readonly value: string; readonly label: string }[]
      readonly onChoose: (value: string) => void
    }
  /** A button that does something, here and now. */
  | {
      readonly kind: 'action'
      readonly label: string
      readonly onRun: () => void
      /** True when it undoes rather than does, so it can be drawn as such. */
      readonly undoes?: boolean
    }
  /** A line of text you type. Committed when you leave the field. */
  | {
      readonly kind: 'text'
      readonly value: string
      readonly placeholder: string
      /** True when it is a credential, so it is not left on the screen. */
      readonly secret?: boolean
      readonly onCommit: (value: string) => void
    }
  /** Something the app knows and you would otherwise have to be told. */
  | { readonly kind: 'fact'; readonly value: string }
  /** The whole table of shortcuts, which is one setting shaped like many. */
  | { readonly kind: 'keys'; readonly rows: readonly KeyRow[] }

export interface KeyRow {
  readonly id: string
  readonly label: string
  /** As it reads on screen: "Ctrl N". Empty when the command has no key. */
  readonly written: string
  /** True when this is not the key the command ships with. */
  readonly changed: boolean
}

export interface SettingRow {
  readonly id: string
  readonly label: string
  /** One line under the label. Why you would touch it, not what it is called. */
  readonly hint?: string
  readonly control: SettingControl
}

export interface SettingGroup {
  readonly id: string
  readonly title: string
  readonly rows: readonly SettingRow[]
}

/**
 * Everything the screen is a function of. Plain values, no callbacks.
 *
 * Kept apart from the actions so that a test can build a state, ask what the
 * screen would contain, and never need a browser or a bridge.
 */
export interface SettingsState {
  readonly theme: Theme
  readonly google: GoogleStatus
  readonly vaultPath: string
  readonly clientId: string
  readonly paths: AppPaths | null
  /** Already carrying your keys rather than the ones they ship with. */
  readonly commands: readonly Command[]
  /** Which of those are yours rather than the ones it shipped with. */
  readonly changed: readonly string[]
}

/** What the screen can ask the app to do. */
export interface SettingsActions {
  readonly onTheme: (theme: Theme) => void
  readonly onConnect: () => void
  readonly onDisconnect: () => void
  readonly onClientId: (value: string) => void
  readonly onChangeVault: () => void
  readonly onRebind: (commandId: string) => void
  readonly onResetKeys: () => void
}

/** The key each command answers to now, as the table shows it. */
export function keyRows(state: SettingsState): readonly KeyRow[] {
  return state.commands.map((command) => ({
    id: command.id,
    label: command.label,
    written: command.hotkey === undefined ? '' : formatHotkey(command.hotkey),
    changed: state.changed.includes(command.id),
  }))
}

/**
 * The account line, in the words the situation deserves.
 *
 * Three states and three different sentences, because "not connected" covers
 * a working account you signed out of and an app that was never told which
 * Google client it is — and those want different words and different buttons.
 */
function accountRows(state: SettingsState, actions: SettingsActions): readonly SettingRow[] {
  const rows: SettingRow[] = [
    {
      id: 'account.status',
      label: 'Google account',
      hint:
        state.google.state === 'connected'
          ? 'Calendar and mail, read-only. Bureau cannot change either.'
          : 'Read-only access to your calendar and mail, once you connect one.',
      control:
        state.google.state === 'connected'
          ? { kind: 'fact', value: state.google.email }
          : {
              kind: 'action',
              label: 'Connect an account',
              onRun: actions.onConnect,
            },
    },
  ]

  if (state.google.state === 'connected') {
    rows.push({
      id: 'account.disconnect',
      label: 'Sign out',
      hint: 'Forgets the token on this machine. Revoking Bureau at Google is separate.',
      control: {
        kind: 'action',
        label: 'Sign out',
        onRun: actions.onDisconnect,
        undoes: true,
      },
    })
  }

  rows.push({
    id: 'account.client',
    label: 'OAuth client id',
    hint: 'Which Google application Bureau signs in as. Yours to create, once.',
    control: {
      kind: 'text',
      value: state.clientId,
      placeholder: '000000000000-something.apps.googleusercontent.com',
      secret: true,
      onCommit: actions.onClientId,
    },
  })

  return rows
}

function aboutRows(state: SettingsState): readonly SettingRow[] {
  if (state.paths === null) return []
  return [
    {
      id: 'about.version',
      label: 'Version',
      control: { kind: 'fact', value: state.paths.version },
    },
    {
      id: 'about.electron',
      label: 'Electron',
      control: { kind: 'fact', value: state.paths.electron },
    },
    {
      id: 'about.config',
      label: 'Settings file',
      hint: 'Everything on this screen, in plain JSON. Edit it by hand if you prefer.',
      control: { kind: 'fact', value: state.paths.configFile },
    },
    {
      id: 'about.tokens',
      label: 'Google token',
      hint: 'Encrypted by Windows for your account alone, and useless on another machine.',
      control: { kind: 'fact', value: state.paths.tokenFile },
    },
  ]
}

/**
 * The whole screen, as data.
 *
 * A group with no rows in it is dropped rather than drawn empty, which is what
 * lets a section exist before the thing it configures does.
 */
export function settingsGroups(
  state: SettingsState,
  actions: SettingsActions,
): readonly SettingGroup[] {
  const groups: SettingGroup[] = [
    {
      id: 'appearance',
      title: 'Appearance',
      rows: [
        {
          id: 'appearance.theme',
          label: 'Theme',
          hint: 'Chosen, not followed: Bureau stays as you set it whatever Windows does.',
          control: {
            kind: 'choice',
            value: state.theme,
            options: [
              { value: 'dark', label: 'After dark' },
              { value: 'light', label: 'Daylight' },
            ],
            onChoose: (value) => {
              actions.onTheme(value === 'light' ? 'light' : 'dark')
            },
          },
        },
      ],
    },
    { id: 'account', title: 'Account', rows: accountRows(state, actions) },
    {
      id: 'vault',
      title: 'Notes',
      rows: [
        {
          id: 'vault.path',
          label: 'Vault folder',
          hint: 'Where your notes are. They are ordinary files and this is an ordinary folder.',
          control: { kind: 'fact', value: state.vaultPath },
        },
        {
          id: 'vault.change',
          label: 'Use a different folder',
          control: { kind: 'action', label: 'Change folder…', onRun: actions.onChangeVault },
        },
      ],
    },
    {
      id: 'keys',
      title: 'Keyboard',
      rows: [
        {
          id: 'keys.table',
          label: 'Shortcuts',
          hint: 'Click a key to record a new one. A key already in use is refused, not stolen.',
          control: { kind: 'keys', rows: keyRows(state) },
        },
        ...(state.changed.length === 0
          ? []
          : [
              {
                id: 'keys.reset',
                label: 'Put the shortcuts back',
                control: {
                  kind: 'action' as const,
                  label: 'Reset to defaults',
                  onRun: actions.onResetKeys,
                  undoes: true,
                },
              },
            ]),
      ],
    },
    { id: 'about', title: 'About', rows: aboutRows(state) },
  ]

  return groups.filter((group) => group.rows.length > 0)
}
