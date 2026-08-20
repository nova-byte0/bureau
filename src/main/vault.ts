import { mkdir, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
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
