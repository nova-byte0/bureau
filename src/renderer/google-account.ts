import type { GoogleStatus } from '../shared/types'

export type GoogleActionKind = 'connect' | 'disconnect' | 'recheck'

export interface GoogleAction {
  readonly kind: GoogleActionKind
  readonly label: string
  readonly commandLabel: string
}

export interface GoogleAccountView {
  readonly line: string
  readonly hint: string | null
  readonly action: GoogleAction | null
}

const CONNECT: GoogleAction = {
  kind: 'connect',
  label: 'Connect…',
  commandLabel: 'Connect Google Calendar…',
}

const RECHECK: GoogleAction = {
  kind: 'recheck',
  label: 'Check again',
  commandLabel: 'Look again for a Google client id',
}

const DISCONNECT: GoogleAction = {
  kind: 'disconnect',
  label: 'Disconnect',
  commandLabel: 'Disconnect Google Calendar',
}

export function describeGoogleAccount(
  status: GoogleStatus,
  connecting: boolean,
): GoogleAccountView {
  if (connecting) {
    return {
      line: 'Waiting for Google…',
      hint: 'Finish signing in, in your browser.',
      action: null,
    }
  }

  if (status.state === 'connected') {
    return { line: status.email, hint: 'Calendar, read-only.', action: DISCONNECT }
  }

  if (status.state === 'unconfigured') {
    return {
      line: 'Calendar not set up',
      hint: `Add an OAuth client id in Settings, or googleClientId to ${status.configFile}, then check again.`,
      action: RECHECK,
    }
  }

  return { line: 'Calendar not connected', hint: status.error ?? null, action: CONNECT }
}
