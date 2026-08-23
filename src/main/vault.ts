import { watch } from 'chokidar'
import type { FSWatcher } from 'chokidar'
import { mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { CalendarEvent, MailThread, ParsedNote, VaultNote } from '../shared/types'
import { draftIn, isoDate, replyHeading } from '../shared/types'
import { frontmatterEnd, parseNote } from './parse'

const MARKDOWN = '.md'

/** Create the vault directory if it is not there yet. Existing folders are left alone. */
export async function ensureVault(vaultPath: string): Promise<void> {
  await mkdir(vaultPath, { recursive: true })
}

async function collect(directory: string, vaultPath: string, found: VaultNote[]): Promise<void> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    // A folder we cannot read is not a reason to fail the whole scan. The rest
    // of the vault is still yours and should still open.
    return
  }

  for (const entry of entries) {
    // Dot-directories are somebody else's business: .git, .obsidian, .trash.
    if (entry.name.startsWith('.')) continue

    const full = join(directory, entry.name)

    // isDirectory() and isFile() are both false for a symlink, so links are
    // skipped and the scan cannot walk into a cycle.
    if (entry.isDirectory()) {
      await collect(full, vaultPath, found)
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(MARKDOWN)) {
      found.push({
        path: full,
        relativePath: relative(vaultPath, full).split(sep).join('/'),
        title: entry.name.slice(0, -MARKDOWN.length),
      })
    }
  }
}

/**
 * Every `.md` file under the vault, sorted by relative path so the order is the
 * same on every run and on every platform. Filenames only: titles that come
 * from inside the file are the index's business, not the scan's.
 *
 * A vault that does not exist yields no notes rather than an error, because the
 * folder can be deleted or a drive unplugged while the app is open, and neither
 * is a crash.
 */
export async function scanNotes(vaultPath: string): Promise<VaultNote[]> {
  const found: VaultNote[] = []
  await collect(vaultPath, vaultPath, found)
  found.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return found
}

/**
 * Is this path actually inside the vault?
 *
 * Every path the window names is checked against this before anything is read
 * or written. The window is our own code, but it is the untrusted side of the
 * bridge, and "open the file at this path" is exactly the message you do not
 * want to take on trust. A relative path that starts with `..`, or one that is
 * still absolute after relative() (a different drive on Windows), is outside.
 */
export function isInsideVault(vaultPath: string, candidate: string): boolean {
  const rel = relative(vaultPath, candidate)
  if (rel === '') return false
  if (isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${sep}`)
}

/** The text of a note, or null if it cannot be read. */
export async function readNote(notePath: string): Promise<string | null> {
  try {
    return await readFile(notePath, 'utf8')
  } catch {
    return null
  }
}

/**
 * Write a note by writing a temporary file, forcing it to disk, and renaming
 * it over the original.
 *
 * The rename is atomic on both Windows and POSIX, so a crash leaves either the
 * whole old note or the whole new one. The sync before it matters as much: a
 * rename that completes while the contents are still in a write cache would
 * survive a power cut as a note full of nothing, which is the single worst bug
 * a notes app can have. Writing in place risks exactly that.
 *
 * A crash between the two steps leaves a stray `.tmp` file, which is harmless:
 * the scan only collects `.md`.
 */
export async function writeNote(notePath: string, text: string): Promise<void> {
  const temporary = `${notePath}.tmp`
  const handle = await open(temporary, 'w')
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(temporary, notePath)

  try {
    const stats = await stat(notePath)
    rememberOwnWrite(notePath, stats.mtimeMs)
  } catch {
    // If it cannot be stat'd we simply do not suppress the echo, and the note
    // gets re-parsed for nothing. Harmless.
  }
}

/** A note plus everything one pass over its text produced. */
export interface IndexedNote {
  readonly path: string
  readonly relativePath: string
  readonly parsed: ParsedNote
  /**
   * The note as written.
   *
   * Kept so search does not re-read the whole vault on every keystroke. A few
   * thousand notes is a few megabytes, and the index is derived and
   * rebuildable, so this costs memory and nothing else.
   */
  readonly text: string
}

/** The filename without its extension, used when the note names itself nothing. */
export function fallbackTitle(notePath: string): string {
  const name = basename(notePath)
  return name.toLowerCase().endsWith(MARKDOWN) ? name.slice(0, -MARKDOWN.length) : name
}

/** Read and parse one note. Null if it has gone away since it was scanned. */
export async function indexNote(vaultPath: string, notePath: string): Promise<IndexedNote | null> {
  const text = await readNote(notePath)
  if (text === null) return null
  return {
    path: notePath,
    relativePath: relative(vaultPath, notePath).split(sep).join('/'),
    parsed: parseNote(text, fallbackTitle(notePath)),
    text,
  }
}

/**
 * One pass over the vault, all in memory.
 *
 * Read in batches rather than all at once: a vault of a few thousand notes
 * would otherwise open a few thousand file handles simultaneously, and the
 * disk is the bottleneck either way.
 */
export async function buildIndex(vaultPath: string): Promise<Map<string, IndexedNote>> {
  const paths = (await scanNotes(vaultPath)).map((note) => note.path)
  const index = new Map<string, IndexedNote>()

  const BATCH = 32
  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH)
    const indexed = await Promise.all(batch.map((path) => indexNote(vaultPath, path)))
    for (const note of indexed) {
      if (note !== null) index.set(note.path, note)
    }
  }

  return index
}

/** What the window needs: a title it can show, sorted the way the scan sorted. */
export function indexToVaultNotes(index: ReadonlyMap<string, IndexedNote>): VaultNote[] {
  return [...index.values()]
    .map((note) => ({
      path: note.path,
      relativePath: note.relativePath,
      title: note.parsed.title,
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

/**
 * Modification times of writes this app made, so the watcher can recognise its
 * own echo.
 *
 * Without this, saving a note produces a change event, which re-parses and
 * re-renders the note you are typing in, and the cursor jumps. Editing feels
 * haunted. Matching on the exact mtime means a genuine external edit a moment
 * later has a different time and is not suppressed.
 */
const ownWrites = new Map<string, number[]>()

/**
 * How many recent writes per note to remember.
 *
 * One is not enough. Creating a note and immediately typing in it produces two
 * writes before the first watcher event has even arrived, and remembering only
 * the latest would let the earlier event through — which would reload the
 * editor out from under the cursor.
 */
const OWN_WRITE_MEMORY = 8

function rememberOwnWrite(notePath: string, mtimeMs: number): void {
  const times = ownWrites.get(notePath) ?? []
  times.push(mtimeMs)
  if (times.length > OWN_WRITE_MEMORY) times.splice(0, times.length - OWN_WRITE_MEMORY)
  ownWrites.set(notePath, times)
}

/** Was this exact version written by us? Asking consumes the record. */
export function isOwnEcho(notePath: string, mtimeMs: number): boolean {
  const times = ownWrites.get(notePath)
  if (times === undefined) return false

  const at = times.indexOf(mtimeMs)
  if (at === -1) return false

  // Drop this one and anything older: watcher events do not arrive out of order.
  times.splice(0, at + 1)
  if (times.length === 0) ownWrites.delete(notePath)
  return true
}

function isAlreadyThere(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'
}

/**
 * Claim an empty file under a name nothing else is using: `stem.ext`, then
 * `stem 2.ext`, and so on.
 *
 * Two callers now — a new note and a dropped attachment — and both need the
 * same property, which is why this is one function rather than two loops that
 * would eventually disagree about what "already taken" means.
 *
 * `wx` is what makes it safe: it fails when the file exists, so asking and
 * claiming are a single step that cannot race another writer. Checking first
 * and then creating would be two, with room between them.
 */
async function createExclusively(
  directory: string,
  stem: string,
  extension: string,
): Promise<string | null> {
  for (let n = 1; n <= 999; n += 1) {
    const full = join(directory, `${stem}${n === 1 ? '' : ` ${String(n)}`}${extension}`)
    try {
      const handle = await open(full, 'wx')
      await handle.close()
      return full
    } catch (error) {
      if (isAlreadyThere(error)) continue
      return null
    }
  }
  return null
}

/**
 * Create an empty note under a name nothing else is using.
 *
 * No name is asked for, because capture is one keystroke and no decision. The
 * note titles itself the moment you write a heading in it, and the index picks
 * that up on the next save. Untitled.md, then Untitled 2.md, and so on.
 */
export async function createNote(vaultPath: string, baseName = 'Untitled'): Promise<string | null> {
  const full = await createExclusively(vaultPath, baseName, MARKDOWN)
  if (full === null) return null

  try {
    const stats = await stat(full)
    rememberOwnWrite(full, stats.mtimeMs)
  } catch {
    // No suppression, so the watcher re-indexes a file we already indexed.
  }
  return full
}

function isHidden(vaultPath: string, candidate: string): boolean {
  if (candidate === vaultPath) return false
  return relative(vaultPath, candidate)
    .split(sep)
    .some((part) => part.startsWith('.'))
}

function isMarkdown(candidate: string): boolean {
  return candidate.toLowerCase().endsWith(MARKDOWN)
}

/**
 * Watch the vault and report markdown that appears, changes or goes away.
 *
 * chokidar rather than node's own watcher, which is unreliable on Windows.
 * awaitWriteFinish is what stops us reading a note an external editor is
 * halfway through writing: Notepad does not write atomically the way we do.
 */
export function watchVault(
  vaultPath: string,
  on: {
    readonly upsert: (notePath: string, mtimeMs: number | null) => void
    readonly remove: (notePath: string) => void
  },
): FSWatcher {
  const watcher = watch(vaultPath, {
    // The index has just been built from the same files; replaying them all as
    // additions would be a second scan for nothing.
    ignoreInitial: true,
    alwaysStat: true,
    ignored: (candidate: string) => isHidden(vaultPath, candidate),
    awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
  })

  const upsert = (notePath: string, stats?: { mtimeMs: number }): void => {
    if (!isMarkdown(notePath)) return
    on.upsert(notePath, stats?.mtimeMs ?? null)
  }

  watcher.on('add', upsert)
  watcher.on('change', upsert)
  watcher.on('unlink', (notePath: string) => {
    if (isMarkdown(notePath)) on.remove(notePath)
  })

  return watcher
}

/** Characters Windows refuses in a filename. Listed, not matched by pattern. */
const ILLEGAL_IN_NAMES = new Set(['<', '>', ':', '"', '/', String.fromCharCode(92), '|', '?', '*'])

/** Names Windows still reserves for devices, decades after it needed to. */
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_unused, i) => `com${String(i + 1)}`),
  ...Array.from({ length: 9 }, (_unused, i) => `lpt${String(i + 1)}`),
])

/**
 * Turn what someone typed into a filename the filesystem will accept.
 *
 * Null when nothing usable is left, so an empty rename does nothing rather
 * than producing a file called ".md".
 */
export function fileNameFor(title: string): string | null {
  let cleaned = ''
  for (const character of title) {
    const code = character.codePointAt(0) ?? 0
    if (code < 32) continue
    cleaned += ILLEGAL_IN_NAMES.has(character) ? ' ' : character
  }

  cleaned = cleaned
    .split(' ')
    .filter((part) => part !== '')
    .join(' ')

  // Windows quietly strips trailing dots and spaces, which would make the name
  // on disk differ from the one that was typed.
  while (cleaned.endsWith('.')) cleaned = cleaned.slice(0, -1).trimEnd()

  if (cleaned === '') return null
  if (RESERVED_NAMES.has(cleaned.toLowerCase())) cleaned = `${cleaned} note`

  return `${cleaned.slice(0, 120).trimEnd()}${MARKDOWN}`
}

/**
 * Rename a note, keeping it in the folder it was already in.
 *
 * Renaming a file is normally something this app only ever suggests. This is
 * the exception the rule allows for: you asked for it, by name, about one note.
 *
 * Refuses rather than overwrites when the new name is taken. There is a gap
 * between that check and the rename in which something else could create the
 * file; nothing else is writing to this vault, and losing that race would be
 * better than the alternative of clobbering a note.
 */
export async function renameNote(
  vaultPath: string,
  notePath: string,
  title: string,
): Promise<string | null> {
  const name = fileNameFor(title)
  if (name === null) return null

  const target = join(dirname(notePath), name)
  if (target === notePath) return notePath
  if (!isInsideVault(vaultPath, target)) return null

  try {
    await stat(target)
    return null
  } catch {
    // Nothing there, which is what we want.
  }

  try {
    await rename(notePath, target)
  } catch {
    return null
  }

  try {
    const stats = await stat(target)
    rememberOwnWrite(target, stats.mtimeMs)
  } catch {
    // No suppression, so the watcher re-indexes a file we already indexed.
  }

  return target
}

/** Where the daily template lives, inside the vault so it is yours to edit. */
export const DAILY_TEMPLATE = 'templates/daily.md'

const STARTER_TEMPLATE = ['# {{date}}', '', '- [ ] ', ''].join('\n')

/** The only substitution the template understands. */
export function fillTemplate(template: string, date: string): string {
  return template.split('{{date}}').join(date)
}

/**
 * Today's note with yesterday's unfinished work already in it.
 *
 * Appended rather than woven in: the template is yours and this does not get
 * to decide where in it anything goes. They land at the end, in the order you
 * wrote them, which is the order you were thinking about them.
 *
 * The text of each task is carried unchanged, so the observation that counts
 * how many days a task has been written on still groups them. What that
 * number means does change — it was evidence you kept re-typing something,
 * and it is now the age of a task that keeps surviving the night — but it is
 * still a true sentence about a real count.
 *
 * Nothing is carried when there is nothing to carry: an empty list leaves the
 * note exactly as the template made it.
 */
export function withCarried(text: string, carried: readonly string[]): string {
  if (carried.length === 0) return text
  // Trailing blank lines go; a trailing space does not. The starter template
  // ends with `- [ ] ` for you to type into, and eating that space would be
  // this feature quietly editing your template on the way past.
  const body = text.replace(/\n+$/, '')
  return [body, '', ...carried, ''].join('\n')
}

/**
 * Today's note, made from the template if it does not exist yet.
 *
 * Opening it twice on the same day opens the same note; this never overwrites
 * what you have already written.
 *
 * If there is no template, one is written into the vault rather than kept
 * inside the app. A template you cannot see is a template you will never
 * change, and the point of storing it in the vault is that it is yours.
 */
export async function openDailyNote(
  vaultPath: string,
  when: Date,
  /** Unfinished lines from the last daily note, carried into this one. */
  carried: readonly string[] = [],
): Promise<{ notePath: string; templatePath: string } | null> {
  const date = isoDate(when)
  const notePath = join(vaultPath, 'daily', `${date}${MARKDOWN}`)
  const templatePath = join(vaultPath, ...DAILY_TEMPLATE.split('/'))

  const already = await readNote(notePath)
  if (already !== null) return { notePath, templatePath }

  let template = await readNote(templatePath)
  if (template === null) {
    try {
      await mkdir(dirname(templatePath), { recursive: true })
      await writeNote(templatePath, STARTER_TEMPLATE)
    } catch {
      // A vault that will not take the template still gets a daily note.
    }
    template = STARTER_TEMPLATE
  }

  try {
    await mkdir(dirname(notePath), { recursive: true })
    await writeNote(notePath, withCarried(fillTemplate(template, date), carried))
  } catch {
    return null
  }

  return { notePath, templatePath }
}

/**
 * What a note about an event is called: its title, then the day it is on.
 *
 * The date is in the name because two standups a fortnight apart are two
 * notes, and a note called "Standup" would be whichever one you wrote first.
 * It lives at the top of the vault like every other note — putting meetings in
 * a folder would be a filing decision made on your behalf.
 */
export function attachedNoteBaseName(title: string, date: string): string | null {
  const name = fileNameFor(`${title} ${date}`)
  return name === null ? null : name.slice(0, -MARKDOWN.length)
}

/** The clock part of an instant, 24-hour, in the timezone you are standing in. */
function clockTime(when: Date): string {
  return `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
}

/**
 * The note Bureau writes for a meeting, once, and never touches again.
 *
 * The frontmatter records what the event was when the note was made: which
 * event, what day, what time. It is not kept in step with Google afterwards
 * and is not meant to be — it is a note about a meeting, and if the meeting
 * moves, what you wrote about it still happened at the time you wrote it. The
 * `event` key is the only part the app reads back, and it is what lets a
 * second click open this note instead of writing another one.
 *
 * Everything is quoted, because YAML would otherwise read `14:00` as a number
 * in base sixty and `google:abc` as the start of a mapping.
 *
 * The tag is `#meeting` and nothing cleverer. Whether something is work or
 * personal cannot be told from the title of an event on one calendar without
 * guessing, and a tag that is wrong a third of the time is one you learn to
 * distrust. It is your note: another tag is a keystroke, and the tag index
 * picks it up the moment you type it.
 */
export function eventNoteText(event: CalendarEvent, key: string): string {
  const start = new Date(event.start)
  const end = new Date(event.end)
  const readable = Number.isNaN(start.getTime()) ? null : start

  const front = [`event: ${yamlQuoted(key)}`]
  if (readable !== null) front.push(`date: ${yamlQuoted(isoDate(readable))}`)
  if (readable !== null && !event.allDay) {
    front.push(`start: ${yamlQuoted(clockTime(readable))}`)
    if (!Number.isNaN(end.getTime())) front.push(`end: ${yamlQuoted(clockTime(end))}`)
  }

  return attachedNoteText(front, event.title, '#meeting')
}

/**
 * A value that will survive being read back as YAML.
 *
 * Single quotes are the safe quoting in YAML — there are no escapes to think
 * about — and the one character that would end the string early is an
 * apostrophe, which is written twice to mean itself. Nothing put through here
 * has ever contained one, and the day something does is the day a note's
 * frontmatter quietly stops parsing.
 */
export function yamlQuoted(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * The note Bureau writes for a mail thread, once, and never touches again.
 *
 * The same bargain as the meeting note. The frontmatter records what the
 * thread was when you started writing about it and is not kept in step with
 * the mailbox afterwards: the conversation moves on, and what you wrote about
 * it still applies to the day you wrote it. Only the `message` key is read
 * back, and it is what lets a second click open this note rather than write
 * another one.
 *
 * The subject is the heading rather than a frontmatter field, because it is
 * the note's own title — and renaming the note should not leave it arguing
 * with a copy of the subject line kept above it.
 *
 * The tag is `#mail` and nothing cleverer, for the reason `#meeting` is:
 * whether a thread is work or personal cannot be told from a subject line
 * without guessing, and a tag that is wrong a third of the time is one you
 * learn to distrust.
 */
export function threadNoteText(thread: MailThread, key: string): string {
  const front = [`message: ${yamlQuoted(key)}`]

  const arrived = new Date(thread.at)
  if (!Number.isNaN(arrived.getTime())) front.push(`date: ${yamlQuoted(isoDate(arrived))}`)
  if (thread.fromAddress !== '') front.push(`from: ${yamlQuoted(thread.fromAddress)}`)

  return attachedNoteText(front, thread.subject, '#mail')
}

/**
 * The shape both attached notes share: what it is about, then the writing.
 *
 * One function because there are two of them now. The frontmatter differs — a
 * meeting has times, a thread has a sender — and the rest is the same note.
 */
function attachedNoteText(front: readonly string[], title: string, tag: string): string {
  return ['---', ...front, '---', '', `# ${title}`, '', tag, '', ''].join('\n')
}

/**
 * Somewhere to write the reply, with what you are answering underneath it.
 *
 * Two headings rather than one, and the order matters both ways. Your draft is
 * at the top because that is what you came to write and what gets copied; the
 * quote is below it, under its own heading, which is exactly what stops the
 * copy taking somebody else's words along with yours.
 *
 * The quote is a copy of somebody else's mail written into your vault, which
 * is a thing Bureau otherwise never does. The difference is that you asked for
 * it: this is not a cache that appears behind you, it is a paragraph put into
 * a note because you clicked a button, the same as if you had pasted it.
 */
export function replySection(to: string, quote: string): string {
  const lines = [replyHeading(to), '', '']
  if (quote.trim() !== '') lines.push('## What they wrote', '', quote.trimEnd(), '')
  return lines.join('\n')
}

/**
 * The note with a reply section in it, or the note exactly as it was.
 *
 * Clicking Draft twice must not write two of them. What is already there is
 * left alone rather than refreshed, for the same reason the rest of an
 * attached note is: the thread moves on, and what you have written about it
 * stays true to the day you wrote it. If a newer message needs quoting, the
 * quote is a paragraph and you have an editor.
 */
export function withReplySection(text: string, section: string): string {
  if (draftIn(text) !== null) return text
  const body = text.replace(/\s+$/, '')
  return `${body}\n\n${section}`
}

/**
 * Set or remove one key in a note's frontmatter, leaving the rest alone.
 *
 * This is the app rewriting a file you wrote, which is the thing rule one says
 * must never happen quietly. It is not quiet: it happens because you dragged
 * one note onto another, and it changes one line.
 *
 * Line-based rather than parse-and-re-emit, deliberately. Running the YAML
 * through a parser and printing it back would reformat everything you had
 * typed there — quoting, key order, comments, blank lines — as the price of
 * changing one value, and a note that comes back looking different after an
 * unrelated edit is a note you stop trusting.
 *
 * A note with no frontmatter gains a block; the last key removed takes the
 * block with it, rather than leaving `---` `---` at the top of the file.
 */
export function withFrontmatterKey(text: string, key: string, value: string | null): string {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const line = value === null ? null : `${key}: ${yamlQuoted(value)}`

  const closing = frontmatterEnd(lines)
  if (closing === null) {
    if (line === null) return text
    // No block yet, so one is written above whatever the note already says.
    return ['---', line, '---', '', ...lines].join(newline)
  }

  const kept: string[] = []
  for (let at = 1; at < closing; at += 1) {
    const existing = lines[at] ?? ''
    if (!startsKey(existing, key)) kept.push(existing)
  }
  if (line !== null) kept.push(line)

  const body = lines.slice(closing + 1)
  if (kept.length === 0) {
    // Nothing left to say. An empty block is noise at the top of every note
    // that ever had a parent and does not any more.
    while (body[0] === '') body.shift()
    return body.join(newline)
  }
  return ['---', ...kept, '---', ...body].join(newline)
}

/** Is this line the key we are replacing, rather than one that merely starts like it? */
function startsKey(line: string, key: string): boolean {
  const colon = line.indexOf(':')
  return colon !== -1 && line.slice(0, colon).trim() === key
}

/* -- attachments ----------------------------------------------------------- */

/**
 * The folder a file attached today goes in.
 *
 * By year, which is the one piece of filing this app does on your behalf and
 * is here for a reason: a single flat folder of screenshots is unusable after
 * a couple of years, and anything finer would be a decision about how you work
 * rather than about how many files fit in a directory.
 *
 * Never nested under the note that used it. A note is a thing you might move,
 * and moving it should not silently take somebody else's picture with it.
 */
export function attachmentFolder(when: Date): string {
  return `attachments/${String(when.getFullYear()).padStart(4, '0')}`
}

/**
 * A filename the filesystem will actually take.
 *
 * Everything before the last slash is dropped, so a name that arrives claiming
 * to be `../../notes.md` becomes `notes.md` and cannot reach out of the folder
 * it is being written into. That is belt and braces — main checks the finished
 * path against the vault as well — but the check that costs nothing is the one
 * worth having twice.
 *
 * Windows also refuses a name ending in a dot or a space, and gets confused by
 * the reserved device names, so both are dealt with here rather than left to
 * fail as a write error somebody has to diagnose. What Windows refuses is
 * `ILLEGAL_IN_NAMES` and `RESERVED_NAMES` above, the same two lists
 * `fileNameFor` answers to: one fact about the filesystem, written down once.
 * What the two do about it differs — a rename you typed keeps its shape and
 * loses the character, a dropped file simply loses it — and that is a decision
 * about the gesture rather than about the filesystem.
 *
 * Spaces and dashes are deliberately kept: both are ordinary in a name a
 * person chose, and stripping them would quietly rename the file you dropped.
 */
export function safeFileName(offered: string): string {
  const base = offered.split(/[/\\]/).pop() ?? ''
  // Control characters are dropped by their code rather than by a character
  // class: a regex containing the control range is one nobody can read, and
  // writing that range as itself is what made a source file binary once.
  let printable = ''
  for (const character of base) {
    if (character.charCodeAt(0) < 32) continue
    if (ILLEGAL_IN_NAMES.has(character)) continue
    printable += character
  }
  const cleaned = printable
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
  if (cleaned === '') return ''
  const stem = cleaned.replace(/\.[^.]*$/, '')
  if (RESERVED_NAMES.has(stem.toLowerCase())) return `_${cleaned}`
  return cleaned.length > 120 ? cleaned.slice(0, 120) : cleaned
}

/** `.png` for `screenshot.png`, empty when there is nothing after a dot. */
function extensionOf(name: string): string {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at).toLowerCase()
}

/**
 * What to call the file, given whatever the clipboard or the drop offered.
 *
 * A dropped file keeps its own name: you chose it, and finding it again by
 * that name is the whole point. A pasted screenshot has no name — Chromium
 * calls every one of them `image.png` — so it is named after the moment
 * instead, which is at least true and at least sorts.
 */
export function attachmentName(offered: string, when: Date): string {
  const safe = safeFileName(offered)
  const stem = safe.replace(/\.[^.]*$/, '')
  if (safe !== '' && stem !== '' && stem.toLowerCase() !== 'image') return safe

  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = `${isoDate(when)} ${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`
  return `${stamp}${extensionOf(safe) === '' ? '.png' : extensionOf(safe)}`
}

/**
 * How a note refers to a file beside it, from where the note actually is.
 *
 * A daily note lives in `daily/`, so the link out of it needs a `..` in front.
 * Written relative to the note rather than to the vault root because markdown
 * is resolved relative to the file it is in — by this editor, and by every
 * other one, which is what keeps the vault worth having outside this app.
 */
export function attachmentLink(noteRelativePath: string, attachmentRelativePath: string): string {
  const from = noteRelativePath.split('/').slice(0, -1)
  const to = attachmentRelativePath.split('/')

  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1

  const up = Array.from({ length: from.length - shared }, () => '..')
  return [...up, ...to.slice(shared)].join('/')
}

/** Which files draw themselves in a note, and which are only ever a link. */
const DRAWN = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.svg'])

export function drawsInline(name: string): boolean {
  return DRAWN.has(extensionOf(name))
}

/**
 * The markdown for an attachment: a picture shows itself, anything else is a
 * link with its own name on it.
 *
 * Spaces are the reason for the angle brackets. `![](2026-08-23 004512.png)`
 * is not a link at all in CommonMark, and a screenshot named after the moment
 * has a space in it every time.
 */
export function attachmentMarkdown(name: string, href: string): string {
  const target = href.includes(' ') ? `<${href}>` : href
  return `${drawsInline(name) ? '!' : ''}[${name}](${target})`
}

/**
 * Put a file in the vault and say where it landed, as a path relative to the
 * vault root. Null when there was nothing usable to write.
 *
 * Main does the writing rather than the window, because every path in this app
 * is already checked here and a second place that writes files is a second
 * place that has to remember to. The window sends bytes and a name it was
 * given; neither is trusted. `safeFileName` takes the tail of the name, and
 * the finished path is checked against the vault afterwards — which is belt
 * and braces, and cheap enough to be worth having twice.
 *
 * Nothing is recorded as our own write, unlike a note. Echo suppression exists
 * so the watcher does not re-parse a file we just saved, and the watcher only
 * ever looks at `.md`: an attachment is invisible to it either way. Recording
 * one would be a line that reads as load-bearing and is not.
 */
export async function storeAttachment(
  vaultPath: string,
  offered: string,
  bytes: Uint8Array,
  when: Date,
): Promise<string | null> {
  // No guard on the name being empty, because `attachmentName` never returns
  // one: a name with nothing usable left in it falls through to the timestamp,
  // the same way a pasted screenshot does. A file you dropped ends up in the
  // vault whatever it was called, which is the right answer — refusing it
  // would lose the file to save you from its name.
  const name = attachmentName(offered, when)

  const folder = join(vaultPath, ...attachmentFolder(when).split('/'))
  if (!isInsideVault(vaultPath, folder)) return null

  try {
    await mkdir(folder, { recursive: true })
  } catch {
    return null
  }

  // Split by hand rather than through extensionOf, which lower-cases: a file
  // you chose keeps its name, and `Holiday.JPG` is part of the name you chose.
  const dot = name.lastIndexOf('.')
  const stem = dot <= 0 ? name : name.slice(0, dot)
  const full = await createExclusively(folder, stem, dot <= 0 ? '' : name.slice(dot))
  if (full === null) return null
  if (!isInsideVault(vaultPath, full)) return null

  try {
    await writeFile(full, bytes)
  } catch {
    return null
  }
  return relative(vaultPath, full).split(sep).join('/')
}
