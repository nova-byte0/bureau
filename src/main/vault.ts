import { watch } from 'chokidar'
import type { FSWatcher } from 'chokidar'
import { mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { CalendarEvent, MailThread, ParsedNote, VaultNote } from '../shared/types'
import { draftIn, isoDate, replyHeading } from '../shared/types'
import { frontmatterEnd, parseNote } from './parse'

const MARKDOWN = '.md'

export async function ensureVault(vaultPath: string): Promise<void> {
  await mkdir(vaultPath, { recursive: true })
}

async function collect(directory: string, vaultPath: string, found: VaultNote[]): Promise<void> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue

    const full = join(directory, entry.name)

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

export async function scanNotes(vaultPath: string): Promise<VaultNote[]> {
  const found: VaultNote[] = []
  await collect(vaultPath, vaultPath, found)
  found.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return found
}

export function isInsideVault(vaultPath: string, candidate: string): boolean {
  const rel = relative(vaultPath, candidate)
  if (rel === '') return false
  if (isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${sep}`)
}

export async function readNote(notePath: string): Promise<string | null> {
  try {
    return await readFile(notePath, 'utf8')
  } catch {
    return null
  }
}

// Write to a temp file and rename: rename is atomic, so a crash leaves either
// the old note or the new one, never a half-written one.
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
  } catch {}
}

export interface IndexedNote {
  readonly path: string
  readonly relativePath: string
  readonly parsed: ParsedNote
  readonly text: string
}

export function fallbackTitle(notePath: string): string {
  const name = basename(notePath)
  return name.toLowerCase().endsWith(MARKDOWN) ? name.slice(0, -MARKDOWN.length) : name
}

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

export function indexToVaultNotes(index: ReadonlyMap<string, IndexedNote>): VaultNote[] {
  return [...index.values()]
    .map((note) => ({
      path: note.path,
      relativePath: note.relativePath,
      title: note.parsed.title,
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

// Echo suppression. The watcher sees our own saves and would re-parse the note
// being typed in, fighting the cursor. Each write records its mtime; the watcher
// ignores an event that matches one. Only .md is watched, so attachments need no
// entry here.
const ownWrites = new Map<string, number[]>()

const OWN_WRITE_MEMORY = 8

function rememberOwnWrite(notePath: string, mtimeMs: number): void {
  const times = ownWrites.get(notePath) ?? []
  times.push(mtimeMs)
  if (times.length > OWN_WRITE_MEMORY) times.splice(0, times.length - OWN_WRITE_MEMORY)
  ownWrites.set(notePath, times)
}

export function isOwnEcho(notePath: string, mtimeMs: number): boolean {
  const times = ownWrites.get(notePath)
  if (times === undefined) return false

  const at = times.indexOf(mtimeMs)
  if (at === -1) return false

  times.splice(0, at + 1)
  if (times.length === 0) ownWrites.delete(notePath)
  return true
}

function isAlreadyThere(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'
}

async function createExclusively(
  directory: string,
  stem: string,
  extension: string,
): Promise<string | null> {
  for (let n = 1; n <= 999; n += 1) {
    const full = join(directory, `${stem}${n === 1 ? '' : ` ${String(n)}`}${extension}`)
    try {
      // 'wx' fails if the file exists, so asking and claiming are one step.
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

export async function createNote(vaultPath: string, baseName = 'Untitled'): Promise<string | null> {
  const full = await createExclusively(vaultPath, baseName, MARKDOWN)
  if (full === null) return null

  try {
    const stats = await stat(full)
    rememberOwnWrite(full, stats.mtimeMs)
  } catch {}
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

export function watchVault(
  vaultPath: string,
  on: {
    readonly upsert: (notePath: string, mtimeMs: number | null) => void
    readonly remove: (notePath: string) => void
  },
): FSWatcher {
  const watcher = watch(vaultPath, {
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

const ILLEGAL_IN_NAMES = new Set(['<', '>', ':', '"', '/', String.fromCharCode(92), '|', '?', '*'])

// Windows still refuses these as filenames, and refuses a trailing dot or space.
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_unused, i) => `com${String(i + 1)}`),
  ...Array.from({ length: 9 }, (_unused, i) => `lpt${String(i + 1)}`),
])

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

  while (cleaned.endsWith('.')) cleaned = cleaned.slice(0, -1).trimEnd()

  if (cleaned === '') return null
  if (RESERVED_NAMES.has(cleaned.toLowerCase())) cleaned = `${cleaned} note`

  return `${cleaned.slice(0, 120).trimEnd()}${MARKDOWN}`
}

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
  } catch {}

  try {
    await rename(notePath, target)
  } catch {
    return null
  }

  try {
    const stats = await stat(target)
    rememberOwnWrite(target, stats.mtimeMs)
  } catch {}

  return target
}

export const DAILY_TEMPLATE = 'templates/daily.md'

const STARTER_TEMPLATE = ['# {{date}}', '', '- [ ] ', ''].join('\n')

export function fillTemplate(template: string, date: string): string {
  return template.split('{{date}}').join(date)
}

export function withCarried(text: string, carried: readonly string[]): string {
  if (carried.length === 0) return text
  const body = text.replace(/\n+$/, '')
  return [body, '', ...carried, ''].join('\n')
}

export async function openDailyNote(
  vaultPath: string,
  when: Date,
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
    } catch {}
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

export function attachedNoteBaseName(title: string, date: string): string | null {
  const name = fileNameFor(`${title} ${date}`)
  return name === null ? null : name.slice(0, -MARKDOWN.length)
}

function clockTime(when: Date): string {
  return `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
}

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

export function yamlQuoted(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

export function threadNoteText(thread: MailThread, key: string): string {
  const front = [`message: ${yamlQuoted(key)}`]

  const arrived = new Date(thread.at)
  if (!Number.isNaN(arrived.getTime())) front.push(`date: ${yamlQuoted(isoDate(arrived))}`)
  if (thread.fromAddress !== '') front.push(`from: ${yamlQuoted(thread.fromAddress)}`)

  return attachedNoteText(front, thread.subject, '#mail')
}

function attachedNoteText(front: readonly string[], title: string, tag: string): string {
  return ['---', ...front, '---', '', `# ${title}`, '', tag, '', ''].join('\n')
}

export function replySection(to: string, quote: string): string {
  const lines = [replyHeading(to), '', '']
  if (quote.trim() !== '') lines.push('## What they wrote', '', quote.trimEnd(), '')
  return lines.join('\n')
}

export function withReplySection(text: string, section: string): string {
  if (draftIn(text) !== null) return text
  const body = text.replace(/\s+$/, '')
  return `${body}\n\n${section}`
}

export function withFrontmatterKey(text: string, key: string, value: string | null): string {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const line = value === null ? null : `${key}: ${yamlQuoted(value)}`

  const closing = frontmatterEnd(lines)
  if (closing === null) {
    if (line === null) return text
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
    while (body[0] === '') body.shift()
    return body.join(newline)
  }
  return ['---', ...kept, '---', ...body].join(newline)
}

function startsKey(line: string, key: string): boolean {
  const colon = line.indexOf(':')
  return colon !== -1 && line.slice(0, colon).trim() === key
}

export function attachmentFolder(when: Date): string {
  return `attachments/${String(when.getFullYear()).padStart(4, '0')}`
}

export function safeFileName(offered: string): string {
  const base = offered.split(/[/\\]/).pop() ?? ''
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

function extensionOf(name: string): string {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at).toLowerCase()
}

export function attachmentName(offered: string, when: Date): string {
  const safe = safeFileName(offered)
  const stem = safe.replace(/\.[^.]*$/, '')
  if (safe !== '' && stem !== '' && stem.toLowerCase() !== 'image') return safe

  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = `${isoDate(when)} ${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`
  return `${stamp}${extensionOf(safe) === '' ? '.png' : extensionOf(safe)}`
}

export function attachmentLink(noteRelativePath: string, attachmentRelativePath: string): string {
  const from = noteRelativePath.split('/').slice(0, -1)
  const to = attachmentRelativePath.split('/')

  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1

  const up = Array.from({ length: from.length - shared }, () => '..')
  return [...up, ...to.slice(shared)].join('/')
}

const DRAWN = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.svg'])

export function drawsInline(name: string): boolean {
  return DRAWN.has(extensionOf(name))
}

export function attachmentMarkdown(name: string, href: string): string {
  const target = href.includes(' ') ? `<${href}>` : href
  return `${drawsInline(name) ? '!' : ''}[${name}](${target})`
}

export async function storeAttachment(
  vaultPath: string,
  offered: string,
  bytes: Uint8Array,
  when: Date,
): Promise<string | null> {
  const name = attachmentName(offered, when)

  const folder = join(vaultPath, ...attachmentFolder(when).split('/'))
  if (!isInsideVault(vaultPath, folder)) return null

  try {
    await mkdir(folder, { recursive: true })
  } catch {
    return null
  }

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
