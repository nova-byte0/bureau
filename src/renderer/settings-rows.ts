import type { Command } from './commands'
import { formatHotkey } from './commands'
import type { AppPaths, GoogleStatus, Theme } from '../shared/types'

export type SettingControl =
  | {
      readonly kind: 'choice'
      readonly value: string
      readonly options: readonly { readonly value: string; readonly label: string }[]
      readonly onChoose: (value: string) => void
    }
  | {
      readonly kind: 'action'
      readonly label: string
      readonly onRun: () => void
      readonly undoes?: boolean
    }
  | {
      readonly kind: 'text'
      readonly value: string
      readonly placeholder: string
      readonly secret?: boolean
      readonly onCommit: (value: string) => void
    }
  | { readonly kind: 'fact'; readonly value: string }
  | { readonly kind: 'keys'; readonly rows: readonly KeyRow[] }

export interface KeyRow {
  readonly id: string
  readonly label: string
  readonly written: string
  readonly changed: boolean
}

export interface SettingRow {
  readonly id: string
  readonly label: string
  readonly hint?: string
  readonly control: SettingControl
}

export interface SettingGroup {
  readonly id: string
  readonly title: string
  readonly rows: readonly SettingRow[]
}

export interface SettingsState {
  readonly theme: Theme
  readonly google: GoogleStatus
  readonly vaultPath: string
  readonly clientId: string
  readonly paths: AppPaths | null
  readonly commands: readonly Command[]
  readonly changed: readonly string[]
}

export interface SettingsActions {
  readonly onTheme: (theme: Theme) => void
  readonly onConnect: () => void
  readonly onDisconnect: () => void
  readonly onClientId: (value: string) => void
  readonly onChangeVault: () => void
  readonly onRebind: (commandId: string) => void
  readonly onResetKeys: () => void
}

export function keyRows(state: SettingsState): readonly KeyRow[] {
  return state.commands.map((command) => ({
    id: command.id,
    label: command.label,
    written: command.hotkey === undefined ? '' : formatHotkey(command.hotkey),
    changed: state.changed.includes(command.id),
  }))
}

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
