import { mkdir, open, readFile, readdir, rename } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { VaultNote } from '../shared/types'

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
 * same on every run and on every platform.
 *
 * A vault that does not exist yields no notes rather than an error, because the
 * folder can be deleted or a drive unplugged while the app is open, and neither
 * is a crash.
 */
export async function listNotes(vaultPath: string): Promise<VaultNote[]> {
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
}
