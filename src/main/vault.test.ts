import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FSWatcher } from 'chokidar'
import { stat } from 'node:fs/promises'
import { draftIn } from '../shared/types'
import { parseNote } from './parse'
import {
  DAILY_TEMPLATE,
  attachmentFolder,
  attachmentLink,
  attachmentMarkdown,
  attachmentName,
  drawsInline,
  safeFileName,
  buildIndex,
  createNote,
  attachedNoteBaseName,
  eventNoteText,
  replySection,
  threadNoteText,
  withFrontmatterKey,
  withReplySection,
  yamlQuoted,
  fillTemplate,
  openDailyNote,
  ensureVault,
  fileNameFor,
  renameNote,
  fallbackTitle,
  indexToVaultNotes,
  isInsideVault,
  isOwnEcho,
  readNote,
  scanNotes,
  storeAttachment,
  watchVault,
  writeNote,
} from './vault'

describe('scanNotes', () => {
  let vault: string

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-vault-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  async function write(relativePath: string, text = ''): Promise<void> {
    const full = join(vault, relativePath)
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, text, 'utf8')
  }

  it('finds notes at the top level', async () => {
    await write('Reading list.md')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Reading list'])
  })

  it('recurses into subdirectories', async () => {
    await write('daily/2026-08-20.md')
    await write('projects/deep/nested/Kickoff.md')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.relativePath)).toEqual([
      'daily/2026-08-20.md',
      'projects/deep/nested/Kickoff.md',
    ])
  })

  it('reports relative paths with forward slashes on every platform', async () => {
    await write('projects/Kickoff.md')
    const notes = await scanNotes(vault)
    expect(notes[0]?.relativePath).toBe('projects/Kickoff.md')
    expect(notes[0]?.relativePath).not.toContain('\\')
  })

  it('gives an absolute path for opening the file', async () => {
    await write('Note.md')
    const notes = await scanNotes(vault)
    expect(notes[0]?.path).toBe(join(vault, 'Note.md'))
  })

  it('skips dot-directories', async () => {
    await write('.obsidian/config.md')
    await write('.git/COMMIT_EDITMSG.md')
    await write('Kept.md')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Kept'])
  })

  it('skips dot-files', async () => {
    await write('.hidden.md')
    await write('Kept.md')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Kept'])
  })

  it('ignores files that are not markdown', async () => {
    await write('notes.txt')
    await write('image.png')
    await write('README.md')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['README'])
  })

  it('accepts an uppercase extension', async () => {
    await write('SHOUTING.MD')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['SHOUTING'])
  })

  it('sorts by relative path so the order is stable', async () => {
    await write('b.md')
    await write('a.md')
    await write('daily/c.md')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.relativePath)).toEqual(['a.md', 'b.md', 'daily/c.md'])
  })

  it('returns nothing for a vault that does not exist, rather than throwing', async () => {
    await expect(scanNotes(join(vault, 'gone'))).resolves.toEqual([])
  })

  it('returns nothing for an empty vault', async () => {
    await expect(scanNotes(vault)).resolves.toEqual([])
  })
})

describe('ensureVault', () => {
  let parent: string

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'bureau-ensure-'))
  })

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true })
  })

  it('creates the folder, including missing parents', async () => {
    const vault = join(parent, 'Documents', 'Bureau')
    await ensureVault(vault)
    await expect(scanNotes(vault)).resolves.toEqual([])
  })

  it('leaves an existing folder and its notes alone', async () => {
    const vault = join(parent, 'Bureau')
    await mkdir(vault, { recursive: true })
    await writeFile(join(vault, 'Existing.md'), '# Existing', 'utf8')
    await ensureVault(vault)
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Existing'])
  })
})

describe('isInsideVault', () => {
  const vault = join(tmpdir(), 'bureau-guard', 'Bureau')

  it('accepts a note directly inside', () => {
    expect(isInsideVault(vault, join(vault, 'Note.md'))).toBe(true)
  })

  it('accepts a note in a subdirectory', () => {
    expect(isInsideVault(vault, join(vault, 'daily', '2026-08-20.md'))).toBe(true)
  })

  it('rejects the vault itself', () => {
    expect(isInsideVault(vault, vault)).toBe(false)
  })

  it('rejects the parent directory', () => {
    expect(isInsideVault(vault, join(vault, '..'))).toBe(false)
  })

  it('rejects a sibling folder that merely shares a prefix', () => {
    // The classic off-by-a-string-compare: BureauOther is not inside Bureau.
    expect(isInsideVault(vault, join(tmpdir(), 'bureau-guard', 'BureauOther', 'Note.md'))).toBe(
      false,
    )
  })

  it('rejects traversal back out of the vault', () => {
    expect(isInsideVault(vault, join(vault, '..', 'escape.md'))).toBe(false)
    expect(isInsideVault(vault, `${vault}/../escape.md`)).toBe(false)
    expect(isInsideVault(vault, join(vault, 'daily', '..', '..', 'escape.md'))).toBe(false)
  })

  it('rejects an unrelated absolute path', () => {
    expect(isInsideVault(vault, join(tmpdir(), 'somewhere-else', 'Note.md'))).toBe(false)
  })
})

describe('readNote and writeNote', () => {
  let vault: string

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-io-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  it('round-trips what was written', async () => {
    const file = join(vault, 'Note.md')
    await writeNote(file, '# Title\n\nSome prose.\n')
    await expect(readNote(file)).resolves.toBe('# Title\n\nSome prose.\n')
  })

  it('replaces the previous contents entirely', async () => {
    const file = join(vault, 'Note.md')
    await writeNote(file, 'the long original version')
    await writeNote(file, 'short')
    await expect(readNote(file)).resolves.toBe('short')
  })

  it('leaves no temporary file behind', async () => {
    await writeNote(join(vault, 'Note.md'), 'text')
    expect(await readdir(vault)).toEqual(['Note.md'])
  })

  it('a stray temporary file is not mistaken for a note', async () => {
    await writeFile(join(vault, 'Note.md.tmp'), 'half a note', 'utf8')
    await writeNote(join(vault, 'Note.md'), 'whole')
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Note'])
  })

  it('keeps text that is not plain ASCII intact', async () => {
    const file = join(vault, 'Unicode.md')
    const text = ['em dash —', 'accents éü', 'CJK 日本語'].join(' ') + '\n'
    await writeNote(file, text)
    await expect(readNote(file)).resolves.toBe(text)
  })

  it('returns null for a note that is not there', async () => {
    await expect(readNote(join(vault, 'Missing.md'))).resolves.toBeNull()
  })

  it('returns null rather than throwing when asked to read a directory', async () => {
    await mkdir(join(vault, 'folder'), { recursive: true })
    await expect(readNote(join(vault, 'folder'))).resolves.toBeNull()
  })
})

describe('buildIndex', () => {
  let vault: string

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-index-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  async function write(relativePath: string, text: string): Promise<void> {
    const full = join(vault, relativePath)
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, text, 'utf8')
  }

  it('titles a note by its first heading rather than its filename', async () => {
    await write('untitled-3.md', '# Thoughts on filing')
    const notes = indexToVaultNotes(await buildIndex(vault))
    expect(notes.map((note) => note.title)).toEqual(['Thoughts on filing'])
  })

  it('prefers a frontmatter title', async () => {
    await write('untitled-3.md', ['---', 'title: Proper name', '---', '# Heading'].join('\n'))
    const notes = indexToVaultNotes(await buildIndex(vault))
    expect(notes.map((note) => note.title)).toEqual(['Proper name'])
  })

  it('falls back to the filename when the note names itself nothing', async () => {
    await write('Reading list.md', 'just prose, no heading')
    const notes = indexToVaultNotes(await buildIndex(vault))
    expect(notes.map((note) => note.title)).toEqual(['Reading list'])
  })

  it('keeps the facts the parser found', async () => {
    await write('Note.md', ['# Note', '- [ ] a task', 'see [[Elsewhere]] #work'].join('\n'))
    const indexed = (await buildIndex(vault)).get(join(vault, 'Note.md'))
    expect(indexed?.parsed.tasks).toHaveLength(1)
    expect(indexed?.parsed.links[0]?.target).toBe('Elsewhere')
    expect(indexed?.parsed.tags).toEqual(['work'])
  })

  it('is keyed by absolute path', async () => {
    await write('Note.md', '# Note')
    expect((await buildIndex(vault)).has(join(vault, 'Note.md'))).toBe(true)
  })

  it('reads more notes than one batch', async () => {
    for (let i = 0; i < 70; i += 1) {
      await write(`note-${String(i).padStart(3, '0')}.md`, `# Note ${i}`)
    }
    expect((await buildIndex(vault)).size).toBe(70)
  })

  it('sorts by relative path, not by title', async () => {
    await write('a.md', '# Zebra')
    await write('b.md', '# Aardvark')
    const notes = indexToVaultNotes(await buildIndex(vault))
    expect(notes.map((note) => note.relativePath)).toEqual(['a.md', 'b.md'])
  })

  it('is empty for an empty vault', async () => {
    expect((await buildIndex(vault)).size).toBe(0)
  })
})

describe('fallbackTitle', () => {
  it('drops the extension', () => {
    expect(fallbackTitle(join('any', 'where', 'Reading list.md'))).toBe('Reading list')
  })

  it('drops an uppercase extension', () => {
    expect(fallbackTitle(join('any', 'SHOUTING.MD'))).toBe('SHOUTING')
  })

  it('keeps dots that are part of the name', () => {
    expect(fallbackTitle(join('any', '2026-08-20.notes.md'))).toBe('2026-08-20.notes')
  })
})

describe('isOwnEcho', () => {
  let vault: string

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-echo-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  it('recognises a write this app just made', async () => {
    const file = join(vault, 'Note.md')
    await writeNote(file, 'text')
    const { mtimeMs } = await stat(file)
    expect(isOwnEcho(file, mtimeMs)).toBe(true)
  })

  it('only answers yes once, so a later edit is not swallowed', async () => {
    const file = join(vault, 'Note.md')
    await writeNote(file, 'text')
    const { mtimeMs } = await stat(file)
    expect(isOwnEcho(file, mtimeMs)).toBe(true)
    expect(isOwnEcho(file, mtimeMs)).toBe(false)
  })

  it('does not recognise a different modification time', async () => {
    const file = join(vault, 'Note.md')
    await writeNote(file, 'text')
    const { mtimeMs } = await stat(file)
    expect(isOwnEcho(file, mtimeMs + 1000)).toBe(false)
  })

  it('does not recognise a file it never wrote', () => {
    expect(isOwnEcho(join(vault, 'Never.md'), 12345)).toBe(false)
  })
})

describe('watchVault', () => {
  let vault: string
  let watcher: FSWatcher | null = null
  let touched: string[] = []
  let removed: string[] = []

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-watch-'))
    touched = []
    removed = []
    const started = watchVault(vault, {
      upsert: (notePath) => {
        touched.push(notePath)
      },
      remove: (notePath) => {
        removed.push(notePath)
      },
    })
    // chokidar does its own first scan before it reports anything. Writing a
    // file before that finishes is a race the test would lose intermittently.
    await new Promise<void>((resolve) =>
      started.once('ready', () => {
        resolve()
      }),
    )
    watcher = started
  })

  afterEach(async () => {
    await watcher?.close()
    watcher = null
    await rm(vault, { recursive: true, force: true })
  })

  async function settle(check: () => boolean, timeoutMs = 8000): Promise<void> {
    const started = Date.now()
    while (!check()) {
      if (Date.now() - started > timeoutMs) throw new Error('watcher did not report in time')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  it('reports a note that appears', async () => {
    const file = join(vault, 'Appeared.md')
    await writeFile(file, '# Appeared', 'utf8')
    await settle(() => touched.includes(file))
  }, 15000)

  it('reports a note that is edited', async () => {
    const file = join(vault, 'Edited.md')
    await writeFile(file, '# One', 'utf8')
    await settle(() => touched.includes(file))
    touched = []
    await writeFile(file, '# Two', 'utf8')
    await settle(() => touched.includes(file))
  }, 20000)

  it('reports a note that is deleted', async () => {
    const file = join(vault, 'Doomed.md')
    await writeFile(file, '# Doomed', 'utf8')
    await settle(() => touched.includes(file))
    await rm(file)
    await settle(() => removed.includes(file))
  }, 20000)

  it('says nothing about files that are not markdown', async () => {
    const ignored = join(vault, 'photo.png')
    const noticed = join(vault, 'Note.md')
    await writeFile(ignored, 'not a note', 'utf8')
    await writeFile(noticed, '# Note', 'utf8')
    await settle(() => touched.includes(noticed))
    expect(touched).not.toContain(ignored)
  }, 15000)

  it('says nothing about dot-directories', async () => {
    await mkdir(join(vault, '.git'), { recursive: true })
    const hidden = join(vault, '.git', 'COMMIT_EDITMSG.md')
    const noticed = join(vault, 'Note.md')
    await writeFile(hidden, 'internal', 'utf8')
    await writeFile(noticed, '# Note', 'utf8')
    await settle(() => touched.includes(noticed))
    expect(touched).not.toContain(hidden)
  }, 15000)
})

describe('createNote', () => {
  let vault: string

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-create-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  it('creates an untitled note without asking for a name', async () => {
    const created = await createNote(vault)
    expect(created).toBe(join(vault, 'Untitled.md'))
  })

  it('creates an empty note, not a templated one', async () => {
    const created = await createNote(vault)
    await expect(readNote(created ?? '')).resolves.toBe('')
  })

  it('steps aside for a name already taken', async () => {
    await createNote(vault)
    expect(await createNote(vault)).toBe(join(vault, 'Untitled 2.md'))
    expect(await createNote(vault)).toBe(join(vault, 'Untitled 3.md'))
  })

  it('steps aside for a name taken by something it did not create', async () => {
    await writeFile(join(vault, 'Untitled.md'), 'yours', 'utf8')
    expect(await createNote(vault)).toBe(join(vault, 'Untitled 2.md'))
  })

  it('never overwrites what is already there', async () => {
    await writeFile(join(vault, 'Untitled.md'), 'precious', 'utf8')
    await createNote(vault)
    await expect(readNote(join(vault, 'Untitled.md'))).resolves.toBe('precious')
  })

  it('shows up in a scan of the vault', async () => {
    await createNote(vault)
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Untitled'])
  })

  it('records the new file as our own write, so the watcher stays quiet', async () => {
    const created = await createNote(vault)
    const { mtimeMs } = await stat(created ?? '')
    expect(isOwnEcho(created ?? '', mtimeMs)).toBe(true)
  })

  it('returns null rather than throwing when the vault is not there', async () => {
    await expect(createNote(join(vault, 'gone'))).resolves.toBeNull()
  })
})

describe('fileNameFor', () => {
  it('keeps an ordinary title', () => {
    expect(fileNameFor('Weekly review')).toBe('Weekly review.md')
  })

  it('replaces characters Windows refuses', () => {
    expect(fileNameFor('bugs: fixed / broken?')).toBe('bugs fixed broken.md')
  })

  it('replaces a backslash, which would otherwise be a folder', () => {
    expect(fileNameFor(`notes` + String.fromCharCode(92) + `today`)).toBe('notes today.md')
  })

  it('strips control characters', () => {
    expect(fileNameFor('tab' + String.fromCharCode(9) + 'here')).toBe('tabhere.md')
  })

  it('collapses runs of spaces', () => {
    expect(fileNameFor('  too    many   spaces  ')).toBe('too many spaces.md')
  })

  it('drops trailing dots, which Windows silently removes anyway', () => {
    expect(fileNameFor('what happened...')).toBe('what happened.md')
  })

  it('keeps dots in the middle', () => {
    expect(fileNameFor('2026-08-21.review')).toBe('2026-08-21.review.md')
  })

  it('sidesteps reserved device names', () => {
    expect(fileNameFor('CON')).toBe('CON note.md')
    expect(fileNameFor('lpt1')).toBe('lpt1 note.md')
  })

  it('caps a very long title', () => {
    const name = fileNameFor('x'.repeat(400))
    expect(name?.length).toBeLessThanOrEqual(123)
  })

  it('refuses a title with nothing usable in it', () => {
    expect(fileNameFor('')).toBeNull()
    expect(fileNameFor('   ')).toBeNull()
    expect(fileNameFor('///')).toBeNull()
  })
})

describe('renameNote', () => {
  let vault: string

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-rename-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  it('renames the file on disk', async () => {
    const before = join(vault, 'Untitled.md')
    await writeNote(before, 'contents')
    const after = await renameNote(vault, before, 'App feedback')
    expect(after).toBe(join(vault, 'App feedback.md'))
    await expect(readNote(join(vault, 'App feedback.md'))).resolves.toBe('contents')
  })

  it('leaves nothing behind under the old name', async () => {
    const before = join(vault, 'Untitled.md')
    await writeNote(before, 'contents')
    await renameNote(vault, before, 'Renamed')
    expect(await readdir(vault)).toEqual(['Renamed.md'])
  })

  it('keeps the note in the folder it was already in', async () => {
    await mkdir(join(vault, 'daily'), { recursive: true })
    const before = join(vault, 'daily', 'Untitled.md')
    await writeNote(before, 'contents')
    expect(await renameNote(vault, before, 'Monday')).toBe(join(vault, 'daily', 'Monday.md'))
  })

  it('refuses when the new name is already taken, rather than overwriting', async () => {
    await writeNote(join(vault, 'Taken.md'), 'do not lose me')
    const before = join(vault, 'Untitled.md')
    await writeNote(before, 'contents')

    expect(await renameNote(vault, before, 'Taken')).toBeNull()
    await expect(readNote(join(vault, 'Taken.md'))).resolves.toBe('do not lose me')
    await expect(readNote(before)).resolves.toBe('contents')
  })

  it('does nothing when the name has not changed', async () => {
    const before = join(vault, 'Same.md')
    await writeNote(before, 'contents')
    expect(await renameNote(vault, before, 'Same')).toBe(before)
    await expect(readNote(before)).resolves.toBe('contents')
  })

  it('refuses a title that sanitises to nothing', async () => {
    const before = join(vault, 'Untitled.md')
    await writeNote(before, 'contents')
    expect(await renameNote(vault, before, '   ')).toBeNull()
    await expect(readNote(before)).resolves.toBe('contents')
  })

  it('cannot be used to move a note out of the vault', async () => {
    const before = join(vault, 'Untitled.md')
    await writeNote(before, 'contents')
    expect(
      await renameNote(
        vault,
        before,
        '..' + String.fromCharCode(92) + '..' + String.fromCharCode(92) + 'escaped',
      ),
    ).not.toBeNull()
    // The separators were stripped, so it stayed put under a flattened name.
    expect(await readdir(vault)).toEqual(['.. .. escaped.md'])
  })

  it('records the new name as our own write, so the watcher stays quiet', async () => {
    const before = join(vault, 'Untitled.md')
    await writeNote(before, 'contents')
    const after = await renameNote(vault, before, 'Quiet')
    const { mtimeMs } = await stat(after ?? '')
    expect(isOwnEcho(after ?? '', mtimeMs)).toBe(true)
  })

  it('returns null when the note is not there', async () => {
    expect(await renameNote(vault, join(vault, 'Missing.md'), 'Anything')).toBeNull()
  })
})

describe('fillTemplate', () => {
  it('substitutes the date', () => {
    expect(fillTemplate('# {{date}}', '2026-08-21')).toBe('# 2026-08-21')
  })

  it('substitutes every occurrence', () => {
    expect(fillTemplate('{{date}} and {{date}}', 'x')).toBe('x and x')
  })

  it('leaves a template with no placeholder alone', () => {
    expect(fillTemplate('# Today', '2026-08-21')).toBe('# Today')
  })
})

describe('openDailyNote', () => {
  let vault: string
  const august21 = new Date(2026, 7, 21)

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-daily-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  it('files the note under daily, by date', async () => {
    const made = await openDailyNote(vault, august21)
    expect(made?.notePath).toBe(join(vault, 'daily', '2026-08-21.md'))
  })

  it('writes a template into the vault when there is not one', async () => {
    await openDailyNote(vault, august21)
    const template = await readNote(join(vault, ...DAILY_TEMPLATE.split('/')))
    expect(template).toContain('{{date}}')
  })

  it('fills the date into the new note', async () => {
    const made = await openDailyNote(vault, august21)
    await expect(readNote(made?.notePath ?? '')).resolves.toContain('2026-08-21')
  })

  it('uses a template you wrote yourself', async () => {
    const templatePath = join(vault, ...DAILY_TEMPLATE.split('/'))
    await mkdir(join(templatePath, '..'), { recursive: true })
    await writeNote(templatePath, '# {{date}} standup')

    const made = await openDailyNote(vault, august21)
    await expect(readNote(made?.notePath ?? '')).resolves.toBe('# 2026-08-21 standup')
  })

  it('does not overwrite a note you have already written today', async () => {
    const made = await openDailyNote(vault, august21)
    await writeNote(made?.notePath ?? '', 'things I did today')

    const again = await openDailyNote(vault, august21)
    expect(again?.notePath).toBe(made?.notePath)
    await expect(readNote(again?.notePath ?? '')).resolves.toBe('things I did today')
  })

  it('does not rewrite the template on a later day', async () => {
    const templatePath = join(vault, ...DAILY_TEMPLATE.split('/'))
    await openDailyNote(vault, august21)
    await writeNote(templatePath, '# {{date}} mine now')

    await openDailyNote(vault, new Date(2026, 7, 22))
    await expect(readNote(templatePath)).resolves.toBe('# {{date}} mine now')
  })

  it('gives each day its own note', async () => {
    await openDailyNote(vault, august21)
    await openDailyNote(vault, new Date(2026, 7, 22))
    const notes = await scanNotes(vault)
    expect(notes.map((note) => note.relativePath)).toEqual([
      'daily/2026-08-21.md',
      'daily/2026-08-22.md',
      DAILY_TEMPLATE,
    ])
  })

  it('records both files as our own writes, so the watcher stays quiet', async () => {
    const made = await openDailyNote(vault, august21)
    for (const path of [made?.notePath ?? '', made?.templatePath ?? '']) {
      const { mtimeMs } = await stat(path)
      expect(isOwnEcho(path, mtimeMs)).toBe(true)
    }
  })
})

describe('attachedNoteBaseName', () => {
  it('is the title and the day, so two standups are two notes', () => {
    expect(attachedNoteBaseName('Standup', '2026-08-21')).toBe('Standup 2026-08-21')
  })

  it('takes out what a filename cannot hold', () => {
    expect(attachedNoteBaseName('Review: phase 1/2?', '2026-08-21')).toBe(
      'Review phase 1 2 2026-08-21',
    )
  })

  it('gives back no name when nothing usable is left', () => {
    expect(attachedNoteBaseName('///', '')).toBeNull()
  })
})

describe('eventNoteText', () => {
  const event = {
    id: 'invented1',
    title: 'Design review',
    start: new Date(2026, 7, 21, 14, 0).toISOString(),
    end: new Date(2026, 7, 21, 15, 30).toISOString(),
    allDay: false,
    location: null,
    url: null,
  }

  it('records which event it is about, which is the only part read back', () => {
    expect(eventNoteText(event, 'google:invented1')).toContain("event: 'google:invented1'")
  })

  it('records the day and the local clock times', () => {
    const text = eventNoteText(event, 'google:invented1')
    expect(text).toContain("date: '2026-08-21'")
    expect(text).toContain("start: '14:00'")
    expect(text).toContain("end: '15:30'")
  })

  it('quotes everything, so YAML cannot read a time as a number', () => {
    const text = eventNoteText(event, 'google:invented1')
    expect(text).not.toContain('start: 14:00')
  })

  it('gives an all-day event a date and no clock times', () => {
    const allDay = { ...event, allDay: true, start: new Date(2026, 7, 21).toISOString() }
    const text = eventNoteText(allDay, 'google:invented1')
    expect(text).toContain("date: '2026-08-21'")
    expect(text).not.toContain('start:')
    expect(text).not.toContain('end:')
  })

  it('opens with frontmatter the parser will read', () => {
    expect(eventNoteText(event, 'google:invented1').startsWith('---\n')).toBe(true)
  })

  it('titles the note after the meeting', () => {
    expect(eventNoteText(event, 'google:invented1')).toContain('# Design review')
  })

  it('tags it as a meeting and does not guess at anything else', () => {
    const text = eventNoteText(event, 'google:invented1')
    expect(text).toContain('#meeting')
    expect(text).not.toContain('#work')
    expect(text).not.toContain('#personal')
  })

  it('still writes a usable note when the times make no sense', () => {
    const broken = { ...event, start: 'not a date', end: 'not a date' }
    const text = eventNoteText(broken, 'google:invented1')
    expect(text).toContain("event: 'google:invented1'")
    expect(text).toContain('# Design review')
    expect(text).not.toContain('date:')
  })
})

describe('yamlQuoted', () => {
  it('quotes a plain value', () => {
    expect(yamlQuoted('gmail:abc123')).toBe("'gmail:abc123'")
  })

  it('doubles an apostrophe, which would otherwise end the string early', () => {
    expect(yamlQuoted("o'brien@example.com")).toBe("'o''brien@example.com'")
  })

  it('quotes an empty value rather than writing a bare key', () => {
    expect(yamlQuoted('')).toBe("''")
  })
})

describe('threadNoteText', () => {
  const thread = {
    id: 'invented1',
    subject: 'The quarterly numbers',
    from: 'Jane Doe',
    fromAddress: 'jane@example.com',
    snippet: 'Have you had a chance to look',
    at: new Date(2026, 7, 21, 9, 14).toISOString(),
    unread: false,
    messageCount: 3,
  }

  it('records which thread it is about, which is the only part read back', () => {
    expect(threadNoteText(thread, 'gmail:invented1')).toContain("message: 'gmail:invented1'")
  })

  it('records the day the last message arrived', () => {
    expect(threadNoteText(thread, 'gmail:invented1')).toContain("date: '2026-08-21'")
  })

  it('records who it is from, by address rather than by name', () => {
    expect(threadNoteText(thread, 'gmail:invented1')).toContain("from: 'jane@example.com'")
  })

  it('leaves the sender out rather than writing an empty one', () => {
    const anonymous = { ...thread, fromAddress: '' }
    expect(threadNoteText(anonymous, 'gmail:invented1')).not.toContain('from:')
  })

  it('leaves the date out when the thread carries one it cannot read', () => {
    const broken = { ...thread, at: 'not a date' }
    const text = threadNoteText(broken, 'gmail:invented1')
    expect(text).not.toContain('date:')
    expect(text).toContain("message: 'gmail:invented1'")
  })

  it('opens with the frontmatter, so the note reads from its own title down', () => {
    expect(threadNoteText(thread, 'gmail:invented1').startsWith('---\n')).toBe(true)
  })

  it('makes the subject the note title', () => {
    expect(threadNoteText(thread, 'gmail:invented1')).toContain('# The quarterly numbers')
  })

  it('tags it, and nothing cleverer than that', () => {
    expect(threadNoteText(thread, 'gmail:invented1')).toContain('#mail')
  })

  it('leaves room to write, which is the point of it', () => {
    expect(threadNoteText(thread, 'gmail:invented1').endsWith('\n\n')).toBe(true)
  })

  it('survives an apostrophe in an address rather than writing broken YAML', () => {
    const irish = { ...thread, fromAddress: "o'brien@example.com" }
    expect(threadNoteText(irish, 'gmail:invented1')).toContain("from: 'o''brien@example.com'")
  })
})

describe('replySection', () => {
  const quote = ['> Jane Doe · Yesterday, 17:40', '>', '> Are we still on?'].join('\n')

  it('puts the draft above the quote, which is what keeps them apart', () => {
    const section = replySection('jane@example.com', quote)
    expect(section.indexOf('## Reply')).toBeLessThan(section.indexOf('## What they wrote'))
  })

  it('addresses it to whoever you are answering', () => {
    expect(replySection('jane@example.com', quote)).toContain('## Reply to jane@example.com')
  })

  it('leaves the draft itself empty, because it is yours to write', () => {
    expect(draftIn(replySection('jane@example.com', quote))).toBe('')
  })

  it('reads back exactly what a draft written into it would say', () => {
    const written = replySection('jane@example.com', quote).replace(
      '## Reply to jane@example.com\n',
      '## Reply to jane@example.com\nTuesday works.',
    )
    expect(draftIn(written)).toBe('Tuesday works.')
  })

  it('writes no quote heading when there is nothing to quote', () => {
    expect(replySection('jane@example.com', '   ')).not.toContain('What they wrote')
  })
})

describe('withReplySection', () => {
  const note = ['---', "message: 'gmail:abc'", '---', '', '# A thread', '', '#mail', ''].join('\n')
  const section = replySection('jane@example.com', '> Are we still on?')

  it('adds somewhere to write to a note that has none', () => {
    expect(draftIn(withReplySection(note, section))).toBe('')
  })

  it('leaves what was already in the note alone', () => {
    const grown = withReplySection(note, section)
    expect(grown).toContain("message: 'gmail:abc'")
    expect(grown).toContain('# A thread')
    expect(grown).toContain('#mail')
  })

  it('does not write a second one, however many times you ask', () => {
    const once = withReplySection(note, section)
    const twice = withReplySection(once, section)
    expect(twice).toBe(once)
  })

  it('does not touch a draft you have already written', () => {
    const written = withReplySection(note, section).replace(
      '## Reply to jane@example.com\n',
      '## Reply to jane@example.com\nTuesday works.',
    )
    expect(withReplySection(written, section)).toBe(written)
    expect(draftIn(withReplySection(written, section))).toBe('Tuesday works.')
  })

  it('separates itself from the writing above rather than running into it', () => {
    expect(withReplySection('# A thread\n\nSome notes.', section)).toContain(
      'Some notes.\n\n## Reply',
    )
  })
})

describe('withFrontmatterKey', () => {
  const NL = String.fromCharCode(10)
  const lines = (...rows: string[]): string => rows.join(NL)

  it('writes a block onto a note that has none, above what it already says', () => {
    const note = lines('# A note', '', 'Some writing.')
    expect(withFrontmatterKey(note, 'parent', 'Trip planning')).toBe(
      lines('---', "parent: 'Trip planning'", '---', '', '# A note', '', 'Some writing.'),
    )
  })

  it('adds a key to a block that is already there', () => {
    const note = lines('---', "message: 'gmail:abc'", '---', '', '# A note')
    expect(withFrontmatterKey(note, 'parent', 'Trip planning')).toBe(
      lines('---', "message: 'gmail:abc'", "parent: 'Trip planning'", '---', '', '# A note'),
    )
  })

  it('replaces a key rather than writing it twice', () => {
    const note = lines('---', "parent: 'Old'", '---', '', 'text')
    const once = withFrontmatterKey(note, 'parent', 'New')
    expect(once).toContain("parent: 'New'")
    expect(once).not.toContain("'Old'")
    expect(once.split('parent:')).toHaveLength(2)
  })

  it('leaves every other key exactly as it was typed', () => {
    const note = lines(
      '---',
      "message: 'gmail:abc'",
      '# a comment somebody wrote',
      'date:    2026-08-21',
      '---',
      'text',
    )
    const updated = withFrontmatterKey(note, 'parent', 'Trip planning')
    expect(updated).toContain('# a comment somebody wrote')
    expect(updated).toContain('date:    2026-08-21')
    expect(updated).toContain("message: 'gmail:abc'")
  })

  it('takes a key back out again', () => {
    const note = lines('---', "message: 'gmail:abc'", "parent: 'Trip'", '---', '', 'text')
    const updated = withFrontmatterKey(note, 'parent', null)
    expect(updated).not.toContain('parent:')
    expect(updated).toContain("message: 'gmail:abc'")
  })

  it('takes the whole block with the last key rather than leaving an empty one', () => {
    const note = lines('---', "parent: 'Trip'", '---', '', '# A note', '', 'text')
    expect(withFrontmatterKey(note, 'parent', null)).toBe(lines('# A note', '', 'text'))
  })

  it('changes nothing when asked to remove a key that was never there', () => {
    const note = lines('# A note', '', 'text')
    expect(withFrontmatterKey(note, 'parent', null)).toBe(note)
  })

  it('is not fooled by a key that merely starts the same way', () => {
    const note = lines('---', "parentage: 'kept'", '---', 'text')
    const updated = withFrontmatterKey(note, 'parent', 'Trip')
    expect(updated).toContain("parentage: 'kept'")
    expect(updated).toContain("parent: 'Trip'")
  })

  it('survives an apostrophe in the name it is writing', () => {
    const note = lines('# A note')
    expect(withFrontmatterKey(note, 'parent', "Tom's plans")).toContain("parent: 'Tom''s plans'")
  })

  it('reads what it wrote', () => {
    const note = lines('# A note', '', 'text')
    const nested = withFrontmatterKey(note, 'parent', 'Trip planning')
    expect(parseNote(nested, 'Untitled').frontmatter?.['parent']).toBe('Trip planning')
  })

  it('reads what it wrote alongside a key that was already there', () => {
    const note = lines('---', "message: 'gmail:abc'", '---', '', '# A note')
    const parsed = parseNote(withFrontmatterKey(note, 'parent', 'Trip planning'), 'Untitled')
    expect(parsed.frontmatter?.['parent']).toBe('Trip planning')
    expect(parsed.frontmatter?.['message']).toBe('gmail:abc')
  })

  it('does not turn an opening rule that is not frontmatter into one', () => {
    // A horizontal rule at the top of a note, never closed. Parsing agrees it
    // is not frontmatter, so writing must not pretend it is.
    const note = lines('---', '', 'Just a rule and some text.')
    const updated = withFrontmatterKey(note, 'parent', 'Trip')
    expect(parseNote(updated, 'Untitled').frontmatter?.['parent']).toBe('Trip')
  })
})

/**
 * Attachments: the pure half. Nothing here writes a file — where a dropped
 * image goes, what it ends up called, and how a note refers to it afterwards.
 */
describe('where an attachment goes', () => {
  it('is filed by the year it arrived in', () => {
    expect(attachmentFolder(new Date(2026, 7, 23))).toBe('attachments/2026')
    expect(attachmentFolder(new Date(2031, 0, 1))).toBe('attachments/2031')
  })
})

describe('what an attachment is called', () => {
  const when = new Date(2026, 7, 23, 0, 45, 12)

  it('keeps the name of a file you chose', () => {
    expect(attachmentName('holiday photo.png', when)).toBe('holiday photo.png')
  })

  it('keeps spaces and dashes, which are ordinary in a filename', () => {
    expect(attachmentName('a-b c.png', when)).toBe('a-b c.png')
  })

  it('names a pasted screenshot after the moment instead', () => {
    // Chromium calls every pasted image image.png, so keeping that name would
    // make every screenshot collide with every other one.
    expect(attachmentName('image.png', when)).toBe('2026-08-23 004512.png')
    expect(attachmentName('', when)).toBe('2026-08-23 004512.png')
  })

  it('keeps the kind of file a paste actually was', () => {
    expect(attachmentName('image.webp', when)).toBe('2026-08-23 004512.webp')
  })

  it('cannot be talked into leaving its folder', () => {
    expect(safeFileName('../../notes.md')).toBe('notes.md')
    expect(safeFileName('C:\\Windows\\System32\\drivers\\etc\\hosts')).toBe('hosts')
  })

  it('drops the characters Windows refuses', () => {
    expect(safeFileName('bad<>name?.png')).toBe('badname.png')
  })

  // The same list `fileNameFor` answers to, which is the point of it being one
  // list: a character either process refuses is a character both refuse, and a
  // test that names them all is what stops the two drifting apart again.
  it('drops every one of them, not just the ones a regex remembered', () => {
    for (const character of ['<', '>', ':', '"', '|', '?', '*']) {
      expect(safeFileName(`a${character}b.png`)).toBe('ab.png')
      expect(fileNameFor(`a${character}b`)).toBe('a b.md')
    }
    // The two separators are the exception, and only for a filename: the tail
    // after the last one is the name, which is what stops a path walking out
    // of the folder it is being written into.
    for (const separator of ['/', String.fromCharCode(92)]) {
      expect(safeFileName(`a${separator}b.png`)).toBe('b.png')
      expect(fileNameFor(`a${separator}b`)).toBe('a b.md')
    }
  })

  it('refuses to hand Windows a reserved device name', () => {
    expect(safeFileName('con.png')).toBe('_con.png')
    expect(safeFileName('LPT1.txt')).toBe('_LPT1.txt')
    expect(safeFileName('com9.png')).toBe('_com9.png')
    expect(fileNameFor('com9')).toBe('com9 note.md')
  })

  it('is empty when there was nothing usable in it', () => {
    expect(safeFileName('???')).toBe('')
  })
})

describe('how a note refers to an attachment', () => {
  it('is a plain path from a note at the top of the vault', () => {
    expect(attachmentLink('Ideas.md', 'attachments/2026/a.png')).toBe('attachments/2026/a.png')
  })

  it('climbs out of the folder the note is in', () => {
    // A daily note lives in daily/, and markdown resolves relative to the file.
    expect(attachmentLink('daily/2026-08-23.md', 'attachments/2026/a.png')).toBe(
      '../attachments/2026/a.png',
    )
  })

  it('climbs as far as it has to', () => {
    expect(attachmentLink('a/b/c/note.md', 'attachments/2026/a.png')).toBe(
      '../../../attachments/2026/a.png',
    )
  })

  it('stays inside a shared folder rather than going up and back down', () => {
    expect(attachmentLink('attachments/2026/note.md', 'attachments/2026/a.png')).toBe('a.png')
  })
})

describe('the markdown an attachment becomes', () => {
  it('shows a picture', () => {
    expect(attachmentMarkdown('a.png', 'attachments/2026/a.png')).toBe(
      '![a.png](attachments/2026/a.png)',
    )
  })

  it('links anything that is not one', () => {
    expect(attachmentMarkdown('notes.pdf', 'attachments/2026/notes.pdf')).toBe(
      '[notes.pdf](attachments/2026/notes.pdf)',
    )
  })

  it('wraps a path with a space in it, or it is not a link at all', () => {
    // A screenshot named after the moment has a space in it every time.
    expect(
      attachmentMarkdown('2026-08-23 004512.png', 'attachments/2026/2026-08-23 004512.png'),
    ).toBe('![2026-08-23 004512.png](<attachments/2026/2026-08-23 004512.png>)')
  })

  it('knows which kinds draw themselves', () => {
    expect(drawsInline('a.PNG')).toBe(true)
    expect(drawsInline('a.svg')).toBe(true)
    expect(drawsInline('a.pdf')).toBe(false)
    expect(drawsInline('a')).toBe(false)
  })
})

describe('storing an attachment', () => {
  let vault: string
  const when = new Date(2026, 7, 23, 0, 45, 12)

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'bureau-vault-'))
  })

  afterEach(async () => {
    await rm(vault, { recursive: true, force: true })
  })

  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

  it('writes the file and says where it went', async () => {
    const at = await storeAttachment(vault, 'diagram.png', bytes('one'), when)
    expect(at).toBe('attachments/2026/diagram.png')
    expect(await readFile(join(vault, 'attachments', '2026', 'diagram.png'), 'utf8')).toBe('one')
  })

  it('makes the year folder that was not there', async () => {
    await storeAttachment(vault, 'diagram.png', bytes('one'), when)
    expect(await readdir(join(vault, 'attachments'))).toStrictEqual(['2026'])
  })

  it('never overwrites a file already there', async () => {
    const first = await storeAttachment(vault, 'diagram.png', bytes('one'), when)
    const second = await storeAttachment(vault, 'diagram.png', bytes('two'), when)
    expect(first).toBe('attachments/2026/diagram.png')
    expect(second).toBe('attachments/2026/diagram 2.png')
    expect(await readFile(join(vault, 'attachments', '2026', 'diagram.png'), 'utf8')).toBe('one')
  })

  it('keeps the case of the name you chose', async () => {
    expect(await storeAttachment(vault, 'Holiday.JPG', bytes('one'), when)).toBe(
      'attachments/2026/Holiday.JPG',
    )
  })

  it('names a pasted screenshot after the moment instead', async () => {
    expect(await storeAttachment(vault, 'image.png', bytes('one'), when)).toBe(
      'attachments/2026/2026-08-23 004512.png',
    )
  })

  it('cannot be talked out of the vault by the name it is given', async () => {
    const at = await storeAttachment(vault, '../../../hosts', bytes('one'), when)
    expect(at).toBe('attachments/2026/hosts')
  })

  it('still keeps a file whose name had nothing usable in it', async () => {
    // Losing the file to save you from its name would be the worse answer, so
    // it falls through to the timestamp exactly as a pasted screenshot does.
    expect(await storeAttachment(vault, '???', bytes('one'), when)).toBe(
      'attachments/2026/2026-08-23 004512.png',
    )
  })

  it('writes the bytes it was given, not a version of them', async () => {
    const raw = new Uint8Array([0, 1, 2, 253, 254, 255])
    const at = await storeAttachment(vault, 'thing.bin', raw, when)
    expect(at).toBe('attachments/2026/thing.bin')
    const back = await readFile(join(vault, 'attachments', '2026', 'thing.bin'))
    expect(new Uint8Array(back)).toStrictEqual(raw)
  })
})
