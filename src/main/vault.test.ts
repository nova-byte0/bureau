import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureVault, listNotes } from './vault'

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
