export type MainView = 'editor' | 'today' | 'mail' | 'graph' | 'settings' | 'colophon'

export type ScreenView = Exclude<MainView, 'editor'>

export type ViewRequest =
  | { readonly kind: 'toggle'; readonly view: ScreenView }
  | { readonly kind: 'open'; readonly view: MainView }
  | { readonly kind: 'note' }

export type ViewFetch = 'today' | 'mail' | 'paths' | 'tally' | null

export interface ViewChange {
  readonly view: MainView
  readonly fetch: ViewFetch
  readonly closesThread: boolean
}

const FETCHES: Readonly<Record<ScreenView, ViewFetch>> = {
  today: 'today',
  mail: 'mail',
  graph: null,
  settings: 'paths',
  colophon: 'tally',
}

export function nextView(current: MainView, request: ViewRequest): ViewChange {
  if (request.kind === 'note') {
    return { view: 'editor', fetch: null, closesThread: false }
  }

  if (request.kind === 'open') {
    if (request.view === 'editor') return { view: 'editor', fetch: null, closesThread: false }
    return { view: request.view, fetch: FETCHES[request.view], closesThread: true }
  }

  if (current === request.view) return { view: 'editor', fetch: null, closesThread: true }
  return { view: request.view, fetch: FETCHES[request.view], closesThread: true }
}
