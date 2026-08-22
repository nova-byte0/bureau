/**
 * What the main area is showing, and what a request does to it.
 *
 * One value rather than one boolean each. They were always meant to be
 * exclusive and nothing enforced it — every function that opened a screen
 * cleared the other four by hand, which is four chances to forget now and a
 * fifth every time a screen is added. It had already been forgotten once, in
 * the place hardest to notice: opening a note from the sidebar set the note
 * and left the screen standing in front of it, so clicking a note did nothing
 * you could see.
 *
 * `editor` is the ground state rather than "none of the others", because the
 * note is what this app is for and the screens are what temporarily cover it.
 *
 * The deciding is here rather than in `App.tsx` for the reason the rest of
 * this folder exists: a component cannot be asked whether it has forgotten a
 * case, and forgetting one is exactly what happened. A test can ask this.
 */
export type MainView = 'editor' | 'today' | 'mail' | 'graph' | 'settings' | 'colophon'

/** Every screen that can cover the note. The editor is not one; it is what they cover. */
export type ScreenView = Exclude<MainView, 'editor'>

/**
 * The three ways the main area is asked to change.
 *
 * `toggle` is the four screens with a button: pressing it again puts the note
 * back, because the button you just pressed is the obvious way out of what it
 * opened. `open` is for the ways in that are not a toggle — the colophon,
 * which you can only reach by typing its name, and closing a screen from
 * inside it. `note` is every route that lands on a note: the sidebar, a link,
 * a search hit, a new note, the daily note, a note opened from a meeting or a
 * thread. That last case is one line here and was five functions before.
 */
export type ViewRequest =
  | { readonly kind: 'toggle'; readonly view: ScreenView }
  | { readonly kind: 'open'; readonly view: MainView }
  | { readonly kind: 'note' }

/** What a screen needs fetched on the way in. Named, not done, so this stays pure. */
export type ViewFetch = 'today' | 'mail' | 'paths' | 'tally' | null

export interface ViewChange {
  readonly view: MainView
  readonly fetch: ViewFetch
  /**
   * Whether an open mail thread closes.
   *
   * Any request for a screen closes it, including the one that leaves a
   * screen: coming back to a message you were reading instead of to the list
   * you were triaging is disorienting, and the list is what the screen is for.
   * Opening a note does not — you are going somewhere else entirely, and the
   * thread is closed on the way back into Mail anyway.
   */
  readonly closesThread: boolean
}

/**
 * What each screen needs fetched.
 *
 * A record rather than a switch, so adding a screen to `MainView` without
 * saying what it fetches will not compile. The graph is the one with nothing
 * to fetch: its own effect rebuilds the layout when the vault changes.
 */
const FETCHES: Readonly<Record<ScreenView, ViewFetch>> = {
  today: 'today',
  mail: 'mail',
  graph: null,
  settings: 'paths',
  colophon: 'tally',
}

/** The main area after this request, and what opening it costs. */
export function nextView(current: MainView, request: ViewRequest): ViewChange {
  if (request.kind === 'note') {
    return { view: 'editor', fetch: null, closesThread: false }
  }

  if (request.kind === 'open') {
    if (request.view === 'editor') return { view: 'editor', fetch: null, closesThread: false }
    return { view: request.view, fetch: FETCHES[request.view], closesThread: true }
  }

  // Pressing the button for the screen you are on puts the note back.
  if (current === request.view) return { view: 'editor', fetch: null, closesThread: true }
  return { view: request.view, fetch: FETCHES[request.view], closesThread: true }
}
