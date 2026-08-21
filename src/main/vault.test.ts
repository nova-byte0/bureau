import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureVault, isInsideVault, listNotes, readNote, writeNote } from './vault'

describe('listNotes', () => {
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
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Reading list'])
  })

  it('recurses into subdirectories', async () => {
    await write('daily/2026-08-20.md')
    await write('projects/deep/nested/Kickoff.md')
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.relativePath)).toEqual([
      'daily/2026-08-20.md',
      'projects/deep/nested/Kickoff.md',
    ])
  })

  it('reports relative paths with forward slashes on every platform', async () => {
    await write('projects/Kickoff.md')
    const notes = await listNotes(vault)
    expect(notes[0]?.relativePath).toBe('projects/Kickoff.md')
    expect(notes[0]?.relativePath).not.toContain('\\')
  })

  it('gives an absolute path for opening the file', async () => {
    await write('Note.md')
    const notes = await listNotes(vault)
    expect(notes[0]?.path).toBe(join(vault, 'Note.md'))
  })

  it('skips dot-directories', async () => {
    await write('.obsidian/config.md')
    await write('.git/COMMIT_EDITMSG.md')
    await write('Kept.md')
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Kept'])
  })

  it('skips dot-files', async () => {
    await write('.hidden.md')
    await write('Kept.md')
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['Kept'])
  })

  it('ignores files that are not markdown', async () => {
    await write('notes.txt')
    await write('image.png')
    await write('README.md')
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['README'])
  })

  it('accepts an uppercase extension', async () => {
    await write('SHOUTING.MD')
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.title)).toEqual(['SHOUTING'])
  })

  it('sorts by relative path so the order is stable', async () => {
    await write('b.md')
    await write('a.md')
    await write('daily/c.md')
    const notes = await listNotes(vault)
    expect(notes.map((note) => note.relativePath)).toEqual(['a.md', 'b.md', 'daily/c.md'])
  })

  it('returns nothing for a vault that does not exist, rather than throwing', async () => {
    await expect(listNotes(join(vault, 'gone'))).resolves.toEqual([])
  })

  it('returns nothing for an empty vault', async () => {
    await expect(listNotes(vault)).resolves.toEqual([])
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
    await expect(listNotes(vault)).resolves.toEqual([])
  })

  it('leaves an existing folder and its notes alone', async () => {
    const vault = join(parent, 'Bureau')
    await mkdir(vault, { recursive: true })
    await writeFile(join(vault, 'Existing.md'), '# Existing', 'utf8')
    await ensureVault(vault)
    const notes = await listNotes(vault)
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
    const notes = await listNotes(vault)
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
