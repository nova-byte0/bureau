import { describe, expect, it } from 'vitest'
import type { AppPaths, GoogleStatus } from '../shared/types'
import type { Command } from './commands'
import type { SettingsActions, SettingsState } from './settings-rows'
import { keyRows, settingsGroups } from './settings-rows'

/**
 * A settings screen is a list that will grow for the rest of the app's life,
 * and the way it goes wrong is silently: a section that renders nothing, a
 * value that does not reflect what is actually set, a button that appears when
 * there is nothing for it to do. None of those throw, and a component cannot
 * be asked whether it forgot one.
 */

/** Invented, like every fixture in this repo. */
const PATHS: AppPaths = {
  configFile: 'C:/userData/config.json',
  tokenFile: 'C:/userData/google-tokens.bin',
  userData: 'C:/userData',
  version: '0.1.0',
  electron: '43.4.1',
}

const COMMANDS: readonly Command[] = [
  { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: () => undefined },
  {
    id: 'settings.open',
    label: 'Settings',
    hotkey: { key: ',', ctrl: true },
    run: () => undefined,
  },
  { id: 'vault.change', label: 'Change vault folder…', run: () => undefined },
]

const NOTHING: SettingsActions = {
  onTheme: () => undefined,
  onConnect: () => undefined,
  onDisconnect: () => undefined,
  onClientId: () => undefined,
  onChangeVault: () => undefined,
  onRebind: () => undefined,
  onResetKeys: () => undefined,
}

function stateWith(partial: Partial<SettingsState> = {}): SettingsState {
  return {
    theme: 'dark',
    google: { state: 'disconnected' } satisfies GoogleStatus,
    vaultPath: 'C:/Notes',
    clientId: '',
    paths: PATHS,
    commands: COMMANDS,
    changed: [],
    ...partial,
  }
}

function groupIds(state: SettingsState): string[] {
  return settingsGroups(state, NOTHING).map((group) => group.id)
}

function rowIds(state: SettingsState, groupId: string): string[] {
  return (
    settingsGroups(state, NOTHING)
      .find((group) => group.id === groupId)
      ?.rows.map((row) => row.id) ?? []
  )
}

describe('settingsGroups', () => {
  it('shows every section it has something to say about', () => {
    expect(groupIds(stateWith())).toEqual(['appearance', 'account', 'vault', 'keys', 'about'])
  })

  it('leaves out a section with nothing in it rather than drawing it empty', () => {
    // Nothing knows where the app keeps its files until the screen has asked.
    expect(groupIds(stateWith({ paths: null }))).not.toContain('about')
  })

  it('never returns a group with no rows, whatever the state', () => {
    for (const state of [
      stateWith(),
      stateWith({ paths: null }),
      stateWith({ google: { state: 'connected', email: 'you@example.com' } }),
      stateWith({ google: { state: 'unconfigured', configFile: 'C:/userData/config.json' } }),
      stateWith({ changed: ['note.new'] }),
    ]) {
      for (const group of settingsGroups(state, NOTHING)) {
        expect(group.rows.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('the theme setting', () => {
  const themeRow = (state: SettingsState) =>
    settingsGroups(state, NOTHING)
      .find((group) => group.id === 'appearance')
      ?.rows.find((row) => row.id === 'appearance.theme')

  it('shows which one is on', () => {
    expect(themeRow(stateWith({ theme: 'light' }))?.control).toMatchObject({
      kind: 'choice',
      value: 'light',
    })
  })

  it('offers both, because a choice you cannot see is not one', () => {
    const control = themeRow(stateWith())?.control
    expect(control?.kind === 'choice' && control.options.map((o) => o.value)).toEqual([
      'dark',
      'light',
    ])
  })
})

describe('the account section', () => {
  it('names the account when there is one, rather than offering to connect again', () => {
    const state = stateWith({ google: { state: 'connected', email: 'you@example.com' } })
    expect(rowIds(state, 'account')).toContain('account.disconnect')
    const status = settingsGroups(state, NOTHING)
      .find((group) => group.id === 'account')
      ?.rows.find((row) => row.id === 'account.status')
    expect(status?.control).toEqual({ kind: 'fact', value: 'you@example.com' })
  })

  it('offers no way to sign out of an account you are not signed in to', () => {
    expect(rowIds(stateWith(), 'account')).not.toContain('account.disconnect')
  })

  it('asks for the client id whether or not an account is connected', () => {
    expect(rowIds(stateWith(), 'account')).toContain('account.client')
    expect(
      rowIds(stateWith({ google: { state: 'connected', email: 'you@example.com' } }), 'account'),
    ).toContain('account.client')
  })

  it('keeps the client id off the screen, because it is a credential', () => {
    const row = settingsGroups(stateWith({ clientId: 'invented' }), NOTHING)
      .find((group) => group.id === 'account')
      ?.rows.find((row) => row.id === 'account.client')
    expect(row?.control).toMatchObject({ kind: 'text', secret: true, value: 'invented' })
  })
})

describe('the keyboard section', () => {
  it('offers to put the shortcuts back only once one has been changed', () => {
    expect(rowIds(stateWith(), 'keys')).not.toContain('keys.reset')
    expect(rowIds(stateWith({ changed: ['note.new'] }), 'keys')).toContain('keys.reset')
  })
})

describe('keyRows', () => {
  it('lists every command, whether or not it has a key', () => {
    expect(keyRows(stateWith()).map((row) => row.id)).toEqual([
      'note.new',
      'settings.open',
      'vault.change',
    ])
  })

  it('writes the key as it reads on a keyboard', () => {
    expect(keyRows(stateWith())[0]?.written).toBe('Ctrl N')
  })

  it('says nothing rather than something wrong for a command with no key', () => {
    expect(keyRows(stateWith())[2]?.written).toBe('')
  })

  it('marks the ones you changed, so the defaults are recognisable', () => {
    const rows = keyRows(stateWith({ changed: ['note.new'] }))
    expect(rows[0]?.changed).toBe(true)
    expect(rows[1]?.changed).toBe(false)
  })
})
