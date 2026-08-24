export interface WindowBounds {
  readonly width: number
  readonly height: number
  readonly x: number | null
  readonly y: number | null
}

export type Theme = 'dark' | 'light'

export type WrittenHotkey = string

export interface SettingsPatch {
  readonly theme?: Theme
  readonly hotkeys?: Readonly<Record<string, WrittenHotkey>>
  readonly googleClientId?: string | null
}

export interface AppPaths {
  readonly configFile: string
  readonly tokenFile: string
  readonly userData: string
  readonly version: string
  readonly electron: string
}

export interface AppConfig {
  readonly vaultPath: string | null
  readonly windowBounds: WindowBounds
  readonly sidebarVisible: boolean
  readonly backlinksVisible: boolean
  readonly googleClientId: string | null
  readonly googleClientSecret: string | null
  readonly theme: Theme
  readonly hotkeys: Readonly<Record<string, WrittenHotkey>>
}

export type GoogleStatus =
  | { readonly state: 'unconfigured'; readonly configFile: string }
  | { readonly state: 'disconnected'; readonly error?: string }
  | { readonly state: 'connected'; readonly email: string }

export interface VaultNote {
  readonly path: string
  readonly relativePath: string
  readonly title: string
}

export function wikiLinkTarget(inner: string): string {
  const pipe = inner.indexOf('|')
  const beforeAlias = pipe === -1 ? inner : inner.slice(0, pipe)
  const hash = beforeAlias.indexOf('#')
  return (hash === -1 ? beforeAlias : beforeAlias.slice(0, hash)).trim()
}

export function isoDate(when: Date): string {
  const year = String(when.getFullYear()).padStart(4, '0')
  const month = String(when.getMonth() + 1).padStart(2, '0')
  const day = String(when.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function plainTaskText(text: string): string {
  return text.replace(/\[\[([^\]]+)\]\]/g, (_all, inner: string) => {
    const pipe = inner.indexOf('|')
    const shown = pipe === -1 ? inner : inner.slice(pipe + 1)
    const hash = shown.indexOf('#')
    return (hash === -1 ? shown : shown.slice(0, hash)).trim()
  })
}

export interface WikiLink {
  readonly target: string
  readonly heading: string | null
  readonly alias: string | null
  readonly line: number
}

export interface Task {
  readonly text: string
  readonly done: boolean
  readonly line: number
}

export interface Heading {
  readonly level: number
  readonly text: string
  readonly line: number
}

export interface ParsedNote {
  readonly title: string
  readonly frontmatter: Record<string, unknown> | null
  readonly headings: readonly Heading[]
  readonly links: readonly WikiLink[]
  readonly tasks: readonly Task[]
  readonly tags: readonly string[]
}

export interface SearchHit {
  readonly line: number
  readonly text: string
  readonly from: number
  readonly to: number
}

export interface SearchResult {
  readonly path: string
  readonly relativePath: string
  readonly title: string
  readonly hits: readonly SearchHit[]
}

export interface TagCount {
  readonly tag: string
  readonly count: number
}

export interface VaultGraph {
  readonly nodes: readonly { readonly id: string; readonly label: string }[]
  readonly edges: readonly { readonly from: string; readonly to: string }[]
}

export interface Flag {
  readonly id: string
  readonly text: string
  readonly path: string | null
  readonly line: number | null
}

export interface VaultTally {
  readonly notes: number
  readonly words: number
  readonly links: number
  readonly unwritten: number
  readonly tags: number
  readonly tasksDone: number
  readonly tasksOpen: number
}

export interface VaultSnapshot {
  readonly notes: readonly VaultNote[]
  readonly linkTargets: Readonly<Record<string, string>>
  readonly parents: Readonly<Record<string, string>>
}

export interface VaultChange extends VaultSnapshot {
  readonly touched: readonly string[]
  readonly removed: readonly string[]
}

export interface CalendarEvent {
  readonly id: string
  readonly title: string
  readonly start: string
  readonly end: string
  readonly allDay: boolean
  readonly location: string | null
  readonly url: string | null
}

export interface TodayTask {
  readonly text: string
  readonly line: number
  readonly path: string
  readonly relativePath: string
  readonly date: string
}

export function googleEventKey(eventId: string): string {
  return `google:${eventId}`
}

export function gmailThreadKey(threadId: string): string {
  return `gmail:${threadId}`
}

export const ATTACHMENT_SCHEME = 'bureau-file'
const ATTACHMENT_ORIGIN = `${ATTACHMENT_SCHEME}://vault/`

export function vaultRelativeHref(noteRelativePath: string, href: string): string | null {
  if (href === '' || href.includes(':') || href.startsWith('/') || href.startsWith('\\'))
    return null

  const parts = noteRelativePath.split('/').slice(0, -1)
  for (const step of href.split('/')) {
    if (step === '' || step === '.') continue
    if (step === '..') {
      if (parts.length === 0) return null
      parts.pop()
      continue
    }
    parts.push(step)
  }
  return parts.length === 0 ? null : parts.join('/')
}

export function attachmentUrl(noteRelativePath: string, href: string): string | null {
  const relative = vaultRelativeHref(noteRelativePath, decodeHref(href))
  if (relative === null) return null
  return ATTACHMENT_ORIGIN + relative.split('/').map(encodeURIComponent).join('/')
}

function decodeHref(href: string): string {
  const bare = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href
  try {
    return decodeURI(bare)
  } catch {
    return bare
  }
}

export function attachmentUrlPath(url: string): string | null {
  if (!url.startsWith(ATTACHMENT_ORIGIN)) return null
  let decoded
  try {
    decoded = decodeURIComponent(
      url.slice(ATTACHMENT_ORIGIN.length).split('?')[0]?.split('#')[0] ?? '',
    )
  } catch {
    return null
  }
  if (decoded === '') return null
  const parts = decoded.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null
  return parts.join('/')
}

export type TodayEvents =
  | { readonly state: 'events'; readonly events: readonly CalendarEvent[] }
  | { readonly state: 'error'; readonly message: string }

export interface MailThread {
  readonly id: string
  readonly subject: string
  readonly from: string
  readonly fromAddress: string
  readonly snippet: string
  readonly at: string
  readonly unread: boolean
  readonly messageCount: number
}

export type MailInbox =
  | { readonly state: 'threads'; readonly threads: readonly MailThread[] }
  | { readonly state: 'unauthorised' }
  | { readonly state: 'error'; readonly message: string }

export interface MailAttachment {
  readonly name: string
  readonly mimeType: string
  readonly bytes: number
}

export interface ThreadMessage {
  readonly id: string
  readonly from: string
  readonly fromAddress: string
  readonly to: readonly string[]
  readonly at: string
  readonly body: string
  readonly quoted: string | null
  readonly converted: boolean
  readonly attachments: readonly MailAttachment[]
  readonly truncated: boolean
  readonly fromMe: boolean
}

export interface ReadThread {
  readonly id: string
  readonly subject: string
  readonly messages: readonly ThreadMessage[]
}

export type MailConversation =
  | { readonly state: 'thread'; readonly thread: ReadThread }
  | { readonly state: 'unauthorised' }
  | { readonly state: 'error'; readonly message: string }

export function replyHeading(to: string): string {
  return to === '' ? '## Reply' : `## Reply to ${to}`
}

export function draftIn(text: string): string | null {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^##\s+Reply\b/.test(line))
  if (start === -1) return null

  const rest = lines.slice(start + 1)
  const ends = rest.findIndex((line) => /^#{1,6}\s/.test(line))
  return (ends === -1 ? rest : rest.slice(0, ends)).join('\n').trim()
}

export interface BureauApi {
  readonly getConfig: () => Promise<AppConfig>
  readonly getSuggestedVault: () => Promise<string>
  readonly acceptSuggestedVault: () => Promise<AppConfig>
  readonly chooseVault: () => Promise<AppConfig>
  readonly getVault: () => Promise<VaultSnapshot>
  readonly saveSettings: (patch: SettingsPatch) => Promise<AppConfig>
  readonly getPaths: () => Promise<AppPaths>
  readonly setSidebarVisible: (visible: boolean) => Promise<void>
  readonly setBacklinksVisible: (visible: boolean) => Promise<void>
  readonly getBacklinks: (path: string) => Promise<readonly VaultNote[]>
  readonly getOutline: (path: string) => Promise<readonly Heading[]>
  readonly search: (query: string) => Promise<readonly SearchResult[]>
  readonly getTags: () => Promise<readonly TagCount[]>
  readonly getTagged: (tag: string) => Promise<readonly VaultNote[]>
  readonly getUnwritten: () => Promise<readonly string[]>
  readonly getGraph: () => Promise<VaultGraph>
  readonly getTally: () => Promise<VaultTally>
  readonly getFlags: () => Promise<readonly Flag[]>
  readonly readNote: (path: string) => Promise<string | null>
  readonly noteEditedAt: (path: string) => Promise<number | null>
  readonly writeNote: (path: string, text: string) => Promise<boolean>
  readonly createNote: (title?: string) => Promise<VaultNote | null>
  readonly storeAttachment: (
    noteRelativePath: string,
    offeredName: string,
    bytes: Uint8Array,
  ) => Promise<string | null>
  readonly chooseAttachment: (noteRelativePath: string) => Promise<string | null>
  readonly openAttachment: (noteRelativePath: string, href: string) => Promise<boolean>
  readonly deleteNote: (path: string) => Promise<boolean>
  readonly renameNote: (path: string, title: string) => Promise<VaultNote | null>
  readonly setNoteParent: (childPath: string, parentTitle: string | null) => Promise<boolean>
  readonly openDailyNote: () => Promise<VaultNote | null>
  readonly getGoogleStatus: () => Promise<GoogleStatus>
  readonly connectGoogle: () => Promise<GoogleStatus>
  readonly disconnectGoogle: () => Promise<GoogleStatus>
  readonly getToday: () => Promise<TodayEvents>
  readonly getMail: () => Promise<MailInbox>
  readonly openThread: (threadId: string) => Promise<MailConversation>
  readonly getThreadNotes: () => Promise<Readonly<Record<string, string>>>
  readonly openThreadNote: (thread: MailThread) => Promise<VaultNote | null>
  readonly openThreadDraft: (thread: MailThread, quote: string) => Promise<VaultNote | null>
  readonly copyToClipboard: (text: string) => void
  readonly getTodayTasks: () => Promise<readonly TodayTask[]>
  readonly getEventNotes: () => Promise<Readonly<Record<string, string>>>
  readonly openEventNote: (event: CalendarEvent) => Promise<VaultNote | null>
  readonly openExternal: (url: string) => void
  readonly onVaultChanged: (listener: (change: VaultChange) => void) => () => void
  readonly onFlushRequested: (listener: () => void) => () => void
  readonly reportFlushed: () => void
}
