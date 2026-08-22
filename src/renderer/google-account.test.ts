import { describe, expect, it } from 'vitest'
import type { GoogleStatus } from '../shared/types'
import { describeGoogleAccount } from './google-account'

const CONFIG_FILE = String.raw`C:\Users\Someone\AppData\Roaming\Bureau\config.json`

describe('describeGoogleAccount', () => {
  it('names the account when one is connected', () => {
    const view = describeGoogleAccount({ state: 'connected', email: 'someone@example.com' }, false)
    expect(view.line).toBe('someone@example.com')
    expect(view.action?.kind).toBe('disconnect')
  })

  it('says the connection is read-only, since that is the whole safety of it', () => {
    const view = describeGoogleAccount({ state: 'connected', email: 'someone@example.com' }, false)
    expect(view.hint).toContain('read-only')
  })

  it('offers to connect when nothing is signed in', () => {
    const view = describeGoogleAccount({ state: 'disconnected' }, false)
    expect(view.action?.kind).toBe('connect')
    expect(view.hint).toBeNull()
  })

  it('shows why the last attempt failed', () => {
    const view = describeGoogleAccount(
      { state: 'disconnected', error: 'Access was not granted.' },
      false,
    )
    expect(view.hint).toBe('Access was not granted.')
    expect(view.action?.kind).toBe('connect')
  })

  it('names both ways in, and hides neither', () => {
    const view = describeGoogleAccount({ state: 'unconfigured', configFile: CONFIG_FILE }, false)
    expect(view.hint).toContain('Settings')
    expect(view.hint).toContain(CONFIG_FILE)
    expect(view.hint).toContain('googleClientId')
  })

  it('offers a way to say the id has been added, rather than a dead end', () => {
    const view = describeGoogleAccount({ state: 'unconfigured', configFile: CONFIG_FILE }, false)
    expect(view.action?.kind).toBe('recheck')
    expect(view.hint).toContain('check again')
  })

  it.each<[string, GoogleStatus]>([
    ['unconfigured', { state: 'unconfigured', configFile: CONFIG_FILE }],
    ['disconnected', { state: 'disconnected' }],
    ['connected', { state: 'connected', email: 'someone@example.com' }],
  ])(
    'says something while a sign-in is in flight, whatever the state was (%s)',
    (_label, status) => {
      const view = describeGoogleAccount(status, true)
      expect(view.line).toBe('Waiting for Google…')
      expect(view.action).toBeNull()
    },
  )

  it.each<[string, GoogleStatus]>([
    ['unconfigured', { state: 'unconfigured', configFile: CONFIG_FILE }],
    ['disconnected', { state: 'disconnected' }],
    ['connected', { state: 'connected', email: 'someone@example.com' }],
  ])('always has a line to show for %s', (_label, status) => {
    expect(describeGoogleAccount(status, false).line).not.toBe('')
  })

  it('gives a button label and a longer one for the palette', () => {
    const action = describeGoogleAccount({ state: 'disconnected' }, false).action
    expect(action?.label).toBe('Connect…')
    expect(action?.commandLabel).toContain('Google Calendar')
  })
})
