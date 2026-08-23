/**
 * The vocabulary both processes agree on.
 *
 * This file imports nothing, and must keep importing nothing. It is the one
 * place where a change to the shape of something becomes a compile error on
 * both sides of the bridge rather than a mismatch discovered at runtime.
 */

/** Where the window was last time, so it opens there again. */
export interface WindowBounds {
  readonly width: number
  readonly height: number
  /** Null until the window has been placed once. */
  readonly x: number | null
  readonly y: number | null
}

/**
 * Dark or light, and never "whatever the machine says".
 *
 * DESIGN.md is emphatic about this: an app that changes colour when the
 * operating system does is not a designed thing, it is two half-designed
 * things. So this is a choice you make once, and it is remembered.
 */
export type Theme = 'dark' | 'light'

/**
 * A hotkey as it is written down between runs: `ctrl+shift+f`, `escape`.
 *
 * A string rather than the structure, because it goes into a JSON file a
 * person may open and edit, and `{"key":"f","ctrl":true,"shift":true}` is not
 * something anybody wants to type.
 */
export type WrittenHotkey = string

/**
 * The parts of the config a settings screen may change.
 *
 * One channel that grows by gaining a field rather than a channel per setting,
 * because the whole point of a settings screen is that more of them arrive.
 * Every field is still named here and checked in main: the window may change
 * these and nothing else.
 */
export interface SettingsPatch {
  readonly theme?: Theme
  /** Only the commands whose key you have changed. The rest keep their own. */
  readonly hotkeys?: Readonly<Record<string, WrittenHotkey>>
  readonly googleClientId?: string | null
}

/** Where things are, for a screen that tells you rather than making you look. */
export interface AppPaths {
  readonly configFile: string
  readonly tokenFile: string
  readonly userData: string
  readonly version: string
  readonly electron: string
}

/**
 * Machine-specific settings, kept in a small JSON file in Electron's userData.
 * Never notes, and never anything you would miss if this file were deleted.
 */
export interface AppConfig {
  /** Null until a vault has been chosen. */
  readonly vaultPath: string | null
  readonly windowBounds: WindowBounds
  readonly sidebarVisible: boolean
  /**
   * The panel down the right-hand side.
   *
   * Named for backlinks because that is all it held when the setting was
   * written, and it holds what the app noticed as well now. The key keeps
   * its old name rather than being renamed under everybody's saved config
   * for the sake of tidiness.
   */
  readonly backlinksVisible: boolean
  /**
   * The OAuth client this copy of Bureau signs in as. Null until you give it
   * one, on the Settings screen or by editing this file. Not a secret and not
   * treated as one: `ARCHITECTURE.md` says why a desktop app cannot have one.
   */
  readonly googleClientId: string | null
  /**
   * Google issues a "secret" to desktop clients and its token endpoint expects
   * it, but a secret that ships inside an application is not one. PKCE is what
   * protects this flow, so this sits in the same plain JSON as everything else
   * — unlike the tokens, which are encrypted.
   */
  readonly googleClientSecret: string | null
  readonly theme: Theme
  /**
   * The hotkeys you have changed, by command id. Absent means the command
   * keeps the key it ships with, so this file holds your decisions rather
   * than a copy of every default that would go stale the moment one changed.
   */
  readonly hotkeys: Readonly<Record<string, WrittenHotkey>>
}

/**
 * Whether Bureau can read a calendar, and whose.
 *
 * Three states rather than a boolean, because "you have not set this up" and
 * "you set it up and are signed out" want different words on screen and a
 * different button underneath them.
 */
export type GoogleStatus =
  /** No client id in the config yet. Carries the file to put one in. */
  | { readonly state: 'unconfigured'; readonly configFile: string }
  /** Configured, and nothing signed in. An error is why the last attempt failed. */
  | { readonly state: 'disconnected'; readonly error?: string }
  | { readonly state: 'connected'; readonly email: string }

/**
 * A note as the window needs to know about it.
 *
 * The title comes from the frontmatter or the first heading, and falls back to
 * the filename. Which is why renaming is seeded with the filename rather than
 * with this: they are not always the same string.
 */
export interface VaultNote {
  /** Absolute, and the only thing main will accept when asked to open one. */
  readonly path: string
  /** Vault-relative, forward slashes on every platform, for display and sorting. */
  readonly relativePath: string
  readonly title: string
}

/**
 * The note name out of the inside of a `[[wikilink]]`.
 *
 * `Target#Heading|shown text` is all three parts; only the first names a file.
 * This lives here because both sides need it: the parser in main builds the
 * index from it, and the editor in the window resolves a click with it. Per
 * ARCHITECTURE, a helper moves to shared when it gets a second caller.
 */
export function wikiLinkTarget(inner: string): string {
  const pipe = inner.indexOf('|')
  const beforeAlias = pipe === -1 ? inner : inner.slice(0, pipe)
  const hash = beforeAlias.indexOf('#')
  return (hash === -1 ? beforeAlias : beforeAlias.slice(0, hash)).trim()
}

/**
 * A task line as it reads on screen.
 *
 * `[[Weekly review]]` becomes Weekly review and `[[a note|the words]]` becomes
 * the words. The brackets are how you write a link, not something to read, and
 * the task is one line among several — the note itself is one click away.
 *
 * This lives here because both sides need it: Today draws a task with it, and
 * the rules in main compare two tasks by it. Per ARCHITECTURE, a helper moves
 * to shared when it gets a second caller, exactly as `wikiLinkTarget` did.
 */
/**
 * A day, as YYYY-MM-DD.
 *
 * Local time, not UTC. At eleven at night your daily note should be today's,
 * not tomorrow's, and a note filed under the wrong day is worse than useless.
 *
 * Shared because both sides need it and needed it in the same words: main
 * names the daily note and stamps frontmatter with this, and the window
 * compares a task's day against it. It was written twice, once as `isoDay`.
 */
export function isoDate(when: Date): string {
  const year = String(when.getFullYear()).padStart(4, '0')
  const month = String(when.getMonth() + 1).padStart(2, '0')
  const day = String(when.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * Two instants on the same calendar day, locally.
 *
 * Local rather than UTC for the same reason as `isoDate`, and it is not
 * `isoDate(a) === isoDate(b)` because that builds two strings to answer a
 * question about three numbers. Written twice before this: once for when a
 * message arrived, once for when a note was last edited.
 */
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

/** A `[[wikilink]]`, as written, before anything knows whether it resolves. */
export interface WikiLink {
  /** The name as written: `Weekly review`, or `projects/Weekly review`. */
  readonly target: string
  /** The `#Heading` part without its hash, or null. */
  readonly heading: string | null
  /** The `|shown text` part, or null. */
  readonly alias: string | null
  /** 1-based, so it matches the line number an editor would show. */
  readonly line: number
}

/** A `- [ ]` or `- [x]` line found in ordinary prose, not a task object. */
export interface Task {
  readonly text: string
  readonly done: boolean
  readonly line: number
}

export interface Heading {
  /** 1 through 6. */
  readonly level: number
  readonly text: string
  readonly line: number
}

/** Everything a single pass over a note's text can tell us about it. */
export interface ParsedNote {
  readonly title: string
  readonly frontmatter: Record<string, unknown> | null
  readonly headings: readonly Heading[]
  readonly links: readonly WikiLink[]
  readonly tasks: readonly Task[]
  readonly tags: readonly string[]
}

/** One line a search matched, with enough either side to recognise it. */
export interface SearchHit {
  /** 1-based, so it matches the line number an editor would show. */
  readonly line: number
  /** A window of the line around the match, with an ellipsis where it was cut. */
  readonly text: string
  /** Where the match sits inside that window, for highlighting. */
  readonly from: number
  readonly to: number
}

export interface SearchResult {
  readonly path: string
  readonly relativePath: string
  readonly title: string
  readonly hits: readonly SearchHit[]
}

/** A tag, and how many notes carry it. */
export interface TagCount {
  readonly tag: string
  readonly count: number
}

/** The vault as nodes and edges: notes, and the links between them. */
export interface VaultGraph {
  readonly nodes: readonly { readonly id: string; readonly label: string }[]
  readonly edges: readonly { readonly from: string; readonly to: string }[]
}

/**
 * One thing the app noticed, which nobody typed.
 *
 * A sentence rather than a structure, because the sentence is the feature: an
 * observation you can disagree with tells you which count is wrong, and one
 * you cannot is a thing you stop reading. Every flag is arithmetic and says so
 * in its own words.
 *
 * `path` is null when there is nowhere in particular to go — a name nobody has
 * written has no file to open.
 */
export interface Flag {
  /** Stable per rule, and there is at most one flag per rule. */
  readonly id: string
  /** One sentence. What it noticed, and the number it noticed it from. */
  readonly text: string
  readonly path: string | null
  /** 1-based, matching what an editor would show. */
  readonly line: number | null
}

/**
 * What the vault adds up to, counted rather than recorded.
 *
 * Every one of these is derived from the index the app already holds, so
 * nothing is stored, nothing is written, and a number that looks wrong is a
 * counting bug rather than a stale field. Asked for in one place only.
 */
export interface VaultTally {
  readonly notes: number
  readonly words: number
  /** Links that resolve to a note that exists. Unwritten ones are counted apart. */
  readonly links: number
  /** Names linked to but never written: notes you meant to write. */
  readonly unwritten: number
  readonly tags: number
  readonly tasksDone: number
  readonly tasksOpen: number
}

/** Everything the window needs to draw the vault. */
export interface VaultSnapshot {
  /** The whole list, already sorted. Simpler than patching it in the window. */
  readonly notes: readonly VaultNote[]
  /**
   * Every name a `[[link]]` could be written as, lowercased, pointing at the
   * file it means.
   *
   * Resolution lives in main, which owns the index. This is the answer rather
   * than the rule, so the window can colour a link and follow a click without
   * a round trip, and without a second implementation drifting from the first.
   */
  readonly linkTargets: Readonly<Record<string, string>>
  /**
   * What each note says it is nested under, by path, as a name rather than a
   * path — resolved through `linkTargets`, exactly as a `[[link]]` is. Nesting
   * is a claim a note makes about itself, so it lives in the note and nothing
   * on disk moves when you change it.
   */
  readonly parents: Readonly<Record<string, string>>
}

/** What the main process reports when the vault changed underneath us. */
export interface VaultChange extends VaultSnapshot {
  /** Notes that appeared or were edited on disk. */
  readonly touched: readonly string[]
  /** Notes that are gone. */
  readonly removed: readonly string[]
}

/**
 * One event, as Today needs it. Not as Google models one.
 *
 * Everything Bureau cannot act on — organisers, attendees, conference links,
 * recurrence rules — is deliberately dropped rather than carried in case it is
 * useful later. Read-only means there is nothing to do with it, and an event
 * that arrives with half a calendar attached invites building a calendar
 * client. The link back to Google is kept for exactly the thing Bureau does
 * not do: change it.
 */
export interface CalendarEvent {
  readonly id: string
  /** Google allows an event with no summary. This is never empty. */
  readonly title: string
  /** An ISO instant. For an all-day event, local midnight of the day it starts. */
  readonly start: string
  readonly end: string
  readonly allDay: boolean
  readonly location: string | null
  readonly url: string | null
}

/**
 * An open `- [ ]` line out of a recent daily note.
 *
 * Not a task object, and nothing new to learn: it is the same line sitting in
 * the same note, found again. Which is why it carries where it came from —
 * clicking it takes you to the line, and finishing it means ticking it there,
 * in your own note, not in a list the app owns.
 */
export interface TodayTask {
  readonly text: string
  /** 1-based, so it matches the line number an editor would show. */
  readonly line: number
  readonly path: string
  readonly relativePath: string
  /** The daily note's own date, YYYY-MM-DD. What makes it recent. */
  readonly date: string
}

/**
 * How a note says which event it is about.
 *
 * The provider is part of the key rather than assumed, so an Outlook event
 * cannot one day collide with a Google one that happens to share an id. This
 * lives here because both sides need it: main writes it into frontmatter, and
 * the window builds it to ask whether a note already exists.
 */
export function googleEventKey(eventId: string): string {
  return `google:${eventId}`
}

/**
 * How a note says which mail thread it is about.
 *
 * The thread, not the message: a thread is the unit you triage, and a note
 * about a conversation should not go stale the moment somebody replies to it.
 * The provider is part of the key for the same reason it is in the event's —
 * so a second mail account somewhere else cannot collide with this one.
 */
export function gmailThreadKey(threadId: string): string {
  return `gmail:${threadId}`
}

/**
 * The scheme a picture in a note is fetched over.
 *
 * A vault image cannot be `file:`. The window is sandboxed and its policy is
 * `img-src 'self' data:`, so a `file://` image simply does not appear — and
 * loosening the policy to allow `file:` would hand the window every file on
 * the machine, which is the one thing the sandbox exists to prevent. A `data:`
 * URI would work and would hold every picture in the note in memory twice.
 *
 * So: a scheme of our own, served by main, which resolves only inside the
 * vault. The host is fixed rather than meaningful — a standard scheme needs
 * one, and naming it after the thing it serves makes the URL read.
 */
export const ATTACHMENT_SCHEME = 'bureau-file'
const ATTACHMENT_ORIGIN = `${ATTACHMENT_SCHEME}://vault/`

/**
 * Where a link in a note points, as a path from the vault root. Null when it
 * points outside the vault or somewhere that is not a file at all.
 *
 * Markdown resolves a relative link against the file it sits in, so this is
 * the same arithmetic every other markdown tool does — `../attachments/x.png`
 * in `daily/2026-08-23.md` is `attachments/x.png`. Anything with a scheme on
 * it is somebody else's business: an `http:` image is a remote image, and this
 * app does not fetch those.
 */
export function vaultRelativeHref(noteRelativePath: string, href: string): string | null {
  if (href === '' || href.includes(':') || href.startsWith('/') || href.startsWith('\\'))
    return null

  const parts = noteRelativePath.split('/').slice(0, -1)
  for (const step of href.split('/')) {
    if (step === '' || step === '.') continue
    if (step === '..') {
      // Out of the vault entirely, which no note may point at.
      if (parts.length === 0) return null
      parts.pop()
      continue
    }
    parts.push(step)
  }
  return parts.length === 0 ? null : parts.join('/')
}

/**
 * The URL the window fetches a note's picture from. Null for a link this app
 * will not serve.
 *
 * Built here rather than in the widget that uses it because it is a contract
 * between the two processes — the window writes these URLs and main answers
 * them — and a contract with one side of it inside a component is one no test
 * can ask a question about.
 */
export function attachmentUrl(noteRelativePath: string, href: string): string | null {
  const relative = vaultRelativeHref(noteRelativePath, decodeHref(href))
  if (relative === null) return null
  return ATTACHMENT_ORIGIN + relative.split('/').map(encodeURIComponent).join('/')
}

/**
 * A markdown link may be percent-encoded and may be wrapped in angle brackets;
 * both are ordinary CommonMark and both arrive here from the parser as written.
 * A screenshot named after the moment has a space in it every time, so this is
 * the common case rather than the exotic one.
 */
function decodeHref(href: string): string {
  const bare = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href
  try {
    return decodeURI(bare)
  } catch {
    // A stray percent is not a reason to fail; it is just not an escape.
    return bare
  }
}

/**
 * The vault-relative path a `bureau-file:` URL is asking for, as main reads it
 * back. Null when the URL is not one of ours or points out of the vault.
 *
 * The inverse of `attachmentUrl`, and here beside it for the reason inverses
 * always belong beside each other: a change to one that is not a change to the
 * other is a bug that shows up as a picture that will not load.
 */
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

/**
 * What today looks like, or why it could not be found out.
 *
 * Never both, and never stale: nothing is cached to disk, so a day that cannot
 * be fetched shows the reason rather than yesterday's answer.
 */
export type TodayEvents =
  | { readonly state: 'events'; readonly events: readonly CalendarEvent[] }
  | { readonly state: 'error'; readonly message: string }

/**
 * A mail thread, reduced to the row it becomes.
 *
 * Nothing here is a copy of your mail. It is a subject, a name, one line of
 * snippet and a time — enough to decide whether to deal with something, which
 * is what triage is. Bodies stay at Google until you ask for one.
 */
export interface MailThread {
  readonly id: string
  /** Never empty: a message with no subject still says so. */
  readonly subject: string
  /** The sender's name, or their address when they did not give one. */
  readonly from: string
  readonly fromAddress: string
  readonly snippet: string
  /** An ISO instant: when the last message arrived. */
  readonly at: string
  readonly unread: boolean
  readonly messageCount: number
}

/**
 * What is waiting on a reply, or why that could not be found out.
 *
 * `unauthorised` is its own state rather than an error, because it is not a
 * failure: the account is connected and working, and consent for mail simply
 * has not been given yet. It wants a button, not an apology.
 */
export type MailInbox =
  | { readonly state: 'threads'; readonly threads: readonly MailThread[] }
  | { readonly state: 'unauthorised' }
  | { readonly state: 'error'; readonly message: string }

/**
 * A file that came with a message. Named, and nothing more.
 *
 * Bureau lists what is attached, because "there is a spreadsheet on this" is
 * often the whole triage decision. It does not fetch it: downloading would be
 * the first thing this app ever wrote to disk from the network, and that is a
 * decision of its own rather than a rider on reading.
 */
export interface MailAttachment {
  readonly name: string
  readonly mimeType: string
  /** As Gmail reports it. Zero when it did not say. */
  readonly bytes: number
}

/**
 * One message of a thread, as text.
 *
 * Text, always. A message that arrived as HTML is flattened before it reaches
 * this side, because the window renders no raw HTML — not for a note, and not
 * for mail either. The side effect is worth having on its own: remote images,
 * and the tracking pixels among them, are never fetched, because nothing is
 * left that could fetch them.
 */
export interface ThreadMessage {
  readonly id: string
  /** The sender's name, or their address when they did not give one. */
  readonly from: string
  readonly fromAddress: string
  readonly to: readonly string[]
  /** An ISO instant: when this message arrived. */
  readonly at: string
  /** Plain text, with the thread it quotes back cut off the bottom. */
  readonly body: string
  /** What was cut, so it can still be asked for. Null when there was none. */
  readonly quoted: string | null
  /** True when this arrived as HTML and Bureau flattened it. */
  readonly converted: boolean
  readonly attachments: readonly MailAttachment[]
  /** True when the body was longer than Bureau shows and was cut short. */
  readonly truncated: boolean
  /** True when you wrote it: a thread you are reading has your words in it too. */
  readonly fromMe: boolean
}

/** A thread with its messages in it, oldest first. */
export interface ReadThread {
  readonly id: string
  /** The subject it started with. Never empty. */
  readonly subject: string
  readonly messages: readonly ThreadMessage[]
}

/**
 * One thread opened for reading, or why it could not be.
 *
 * The same three states as the inbox, for the same reasons: consent that was
 * never given is not a failure, and nothing is cached, so a thread that cannot
 * be fetched says so rather than showing what it said an hour ago.
 */
export type MailConversation =
  | { readonly state: 'thread'; readonly thread: ReadThread }
  | { readonly state: 'unauthorised' }
  | { readonly state: 'error'; readonly message: string }

/**
 * The heading a draft reply lives under, and who it is addressed to.
 *
 * The address sits in the heading rather than in the draft itself, so that
 * copying the draft copies what you wrote and not a To: line that the mail
 * client already knows.
 */
export function replyHeading(to: string): string {
  return to === '' ? '## Reply' : `## Reply to ${to}`
}

/**
 * The draft out of a note, or null when the note has none.
 *
 * Everything under the reply heading up to the next heading of any level,
 * which is what keeps the quoted message — and anything else you happened to
 * write in this note — out of what gets copied.
 *
 * Both sides need this and they have to agree: main writes the section and the
 * window reads it back to put it on the clipboard. A convention held in two
 * places is a convention that drifts, so it is held here, in the file that
 * exists for exactly that.
 */
export function draftIn(text: string): string | null {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^##\s+Reply\b/.test(line))
  if (start === -1) return null

  const rest = lines.slice(start + 1)
  const ends = rest.findIndex((line) => /^#{1,6}\s/.test(line))
  return (ends === -1 ? rest : rest.slice(0, ends)).join('\n').trim()
}

/**
 * Exactly the messages the window may send to the main process.
 *
 * This list is the whole attack surface. Note what is missing: there is no
 * "use this folder" that takes a path. The window can accept the suggestion or
 * open a picker, but it cannot name a directory for main to create.
 */
export interface BureauApi {
  readonly getConfig: () => Promise<AppConfig>
  readonly getSuggestedVault: () => Promise<string>
  readonly acceptSuggestedVault: () => Promise<AppConfig>
  readonly chooseVault: () => Promise<AppConfig>
  readonly getVault: () => Promise<VaultSnapshot>
  /** Change what the settings screen may change, and get the config back. */
  readonly saveSettings: (patch: SettingsPatch) => Promise<AppConfig>
  /** Where the app keeps its things, for the About panel to tell you. */
  readonly getPaths: () => Promise<AppPaths>
  readonly setSidebarVisible: (visible: boolean) => Promise<void>
  readonly setBacklinksVisible: (visible: boolean) => Promise<void>
  /** The notes whose links resolve to this one. Computed, never stored. */
  readonly getBacklinks: (path: string) => Promise<readonly VaultNote[]>
  /** Find notes by what they say. Empty query means no results, not all. */
  readonly search: (query: string) => Promise<readonly SearchResult[]>
  /** Every tag in the vault, most used first. Read out of the notes, not stored. */
  readonly getTags: () => Promise<readonly TagCount[]>
  readonly getTagged: (tag: string) => Promise<readonly VaultNote[]>
  /** Names linked to but never written. Notes you meant to write. */
  readonly getUnwritten: () => Promise<readonly string[]>
  /** Notes as nodes, resolved links as edges. */
  readonly getGraph: () => Promise<VaultGraph>
  /** What the vault adds up to. Counted from the index on the spot. */
  readonly getTally: () => Promise<VaultTally>
  /** What the app noticed about the vault. At most one flag per rule. */
  readonly getFlags: () => Promise<readonly Flag[]>
  /** Null when the note cannot be read, or is not inside the vault. */
  readonly readNote: (path: string) => Promise<string | null>
  /**
   * When the file was last written, as epoch milliseconds. Asked for
   * separately from the text because it changes on every save, while the text
   * in the editor is already known.
   */
  readonly noteEditedAt: (path: string) => Promise<number | null>
  /** False when the write was refused or failed. Never throws at the window. */
  readonly writeNote: (path: string, text: string) => Promise<boolean>
  /**
   * Make an empty note under a name nothing else is using, and return it.
   * No name is asked for: the note titles itself once you write a heading.
   *
   * Optionally named, for a `[[link]]` to a note that does not exist yet.
   */
  readonly createNote: (title?: string) => Promise<VaultNote | null>
  /**
   * Put a file in the vault beside the notes and return the markdown that
   * refers to it, ready to insert where the cursor is. Null when it could not
   * be written.
   *
   * The window sends the bytes and whatever name it was handed by a drop or a
   * paste; main decides what the file is called, where it goes, and how the
   * note refers to it. Nothing the window says about a path is trusted, and it
   * never learns one — what comes back is a link relative to the note.
   */
  readonly storeAttachment: (
    noteRelativePath: string,
    offeredName: string,
    bytes: Uint8Array,
  ) => Promise<string | null>
  /**
   * The same, from the other end: main asks which file, then stores it. Null
   * when the picker was cancelled or the file could not be read.
   *
   * A picker rather than a path from the window, because a path from the
   * window is the one message this app never takes on trust.
   */
  readonly chooseAttachment: (noteRelativePath: string) => Promise<string | null>
  /**
   * Open a file the note links to, in whatever the OS opens that kind of file
   * with. False when the link does not point at a file in the vault.
   *
   * The window sends the link as the note wrote it and the note it was in;
   * main resolves the two, and refuses anything that lands outside the vault.
   * A picture draws itself in the note, so this is for everything else — a PDF
   * you attached and can otherwise only find in Explorer.
   */
  readonly openAttachment: (noteRelativePath: string, href: string) => Promise<boolean>
  /**
   * Send a note to the Recycle Bin, after asking. False when it was refused,
   * cancelled, or could not be moved — the window never assumes it worked.
   */
  readonly deleteNote: (path: string) => Promise<boolean>
  /**
   * Rename a note's file. Main turns the title into a safe filename, so the
   * window names a note, never a path. Null when refused.
   */
  readonly renameNote: (path: string, title: string) => Promise<VaultNote | null>
  /**
   * Nest a note under another, or take it back out with null. Writes one line
   * of the child's own frontmatter and moves no files.
   */
  readonly setNoteParent: (childPath: string, parentTitle: string | null) => Promise<boolean>
  /** Today's note, made from the vault's template the first time each day. */
  readonly openDailyNote: () => Promise<VaultNote | null>
  /** Whether a Google account is connected, and which one. */
  readonly getGoogleStatus: () => Promise<GoogleStatus>
  /**
   * Sign in: consent happens in the OS browser, and the window only learns how
   * it went. Resolves with the status either way and never throws.
   */
  readonly connectGoogle: () => Promise<GoogleStatus>
  /** Forget the tokens. Revoking access at Google's end is a separate matter. */
  readonly disconnectGoogle: () => Promise<GoogleStatus>
  /**
   * Today's events from the connected calendar. Fetched when asked for, held
   * nowhere: this is a view of somebody else's data, not a copy of it.
   */
  readonly getToday: () => Promise<TodayEvents>
  /**
   * The mail threads waiting on a reply from you. Fetched when asked for and
   * held nowhere, like the events.
   */
  readonly getMail: () => Promise<MailInbox>
  /**
   * One thread, with the text of its messages. Fetched when you ask for it,
   * held nowhere. Reading a thread here does not mark it read at Google: the
   * scope is read-only, and an app that quietly changed your mailbox while
   * claiming otherwise would be worth less than no app.
   */
  readonly openThread: (threadId: string) => Promise<MailConversation>
  /**
   * Every note that claims a mail thread, keyed by what it claims. Read out of
   * frontmatter, like the events: the file on disk is what decides.
   */
  readonly getThreadNotes: () => Promise<Readonly<Record<string, string>>>
  /**
   * The note about this thread: opened if it exists, written if it does not.
   * Null when it could not be made.
   */
  readonly openThreadNote: (thread: MailThread) => Promise<VaultNote | null>
  /**
   * The same note, with somewhere to write the reply and the message quoted
   * underneath it. The quote is built by the window, which already has the
   * thread on screen; main only decides where in the note it goes.
   *
   * A draft, and only ever a draft. Bureau holds no scope that could send it:
   * Google grants no way to manage drafts without also granting send, so the
   * draft stays here, in a file of yours, and you send it yourself.
   */
  readonly openThreadDraft: (thread: MailThread, quote: string) => Promise<VaultNote | null>
  /** Put text on the system clipboard. Main owns it, as it owns every OS thing. */
  readonly copyToClipboard: (text: string) => void
  /**
   * Open tasks from the last week of daily notes. From the index, so this
   * works with no network and no account: your own text always shows.
   */
  readonly getTodayTasks: () => Promise<readonly TodayTask[]>
  /**
   * Every note that claims an event, keyed by what it claims. Read out of
   * frontmatter, so the file on disk is what decides, as always.
   */
  readonly getEventNotes: () => Promise<Readonly<Record<string, string>>>
  /**
   * The note about this event: opened if it exists, written if it does not.
   * Null when it could not be made.
   */
  readonly openEventNote: (event: CalendarEvent) => Promise<VaultNote | null>
  /** Hand a link to the OS browser. Main refuses anything but http and https. */
  readonly openExternal: (url: string) => void
  /** Subscribe to vault changes. Returns the function that unsubscribes. */
  readonly onVaultChanged: (listener: (change: VaultChange) => void) => () => void
  /**
   * Main asks the window to write anything outstanding before the app quits.
   * The window must answer with reportFlushed, or the quit waits and gives up.
   */
  readonly onFlushRequested: (listener: () => void) => () => void
  readonly reportFlushed: () => void
}
