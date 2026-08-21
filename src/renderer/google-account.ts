/**
 * What the window says about the calendar connection.
 *
 * A pure function rather than three branches inside the sidebar, for the
 * reason the search overlay taught: a component cannot be asked whether it
 * forgot a case, and the case it forgets is always the empty one. Every state
 * this can be in gets a line of text and, where there is something to do
 * about it, a button.
 */

import type { GoogleStatus } from '../shared/types'

/**
 * Recheck is here because the unconfigured state used to offer nothing to
 * click: the client id goes into a file by hand, and a screen that tells you
 * to edit a file and then gives you no way to say "done" is a dead end.
 */
export type GoogleActionKind = 'connect' | 'disconnect' | 'recheck'

export interface GoogleAction {
  readonly kind: GoogleActionKind
  /** On the button in the sidebar, where the context is already the calendar. */
  readonly label: string
  /** In the palette, where it is one line among everything the app can do. */
  readonly commandLabel: string
}

export interface GoogleAccountView {
  /** The state, in one line: an address, or what is missing. */
  readonly line: string
  /** The next thing to know: where to configure it, or why it failed. */
  readonly hint: string | null
  /** Null when there is genuinely nothing to click. */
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
    // The path is shown rather than hidden in a tooltip. There is no
    // preferences screen and there is not going to be one for this, so the
    // only way in is a file — and a file you are not told about is not a way in.
    return {
      line: 'Calendar not set up',
      hint: `Add a googleClientId to ${status.configFile}, then check again.`,
      action: RECHECK,
    }
  }

  return { line: 'Calendar not connected', hint: status.error ?? null, action: CONNECT }
}
