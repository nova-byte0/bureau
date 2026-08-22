import { parse as parseYaml } from 'yaml'
import type { Heading, ParsedNote, Task, WikiLink } from '../shared/types'
import { wikiLinkTarget } from '../shared/types'

/**
 * Markdown in, facts out. One pass, and it never throws.
 *
 * A malformed note yields fewer facts, never an error. The file is still yours
 * and must still open — a note full of syntax this does not understand is a
 * valid note, and nothing about it is lost.
 */

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/
const TASK = /^[ \t]*[-*+][ \t]+\[([ xX])\][ \t]*(.*)$/
const LINK = /\[\[([^\][]+)\]\]/g
const TAG = /(?:^|[\s(])#([\p{L}\p{N}_/-]+)/gu
const CLOSING_HASHES = /[ \t]+#+[ \t]*$/

interface Fence {
  readonly marker: string
  readonly length: number
}

/**
 * A line that opens or closes a fenced code block: three or more backticks or
 * tildes, indented by at most three spaces.
 */
function fenceAt(line: string): Fence | null {
  const trimmed = line.trimStart()
  if (line.length - trimmed.length > 3) return null

  const marker = trimmed[0]
  if (marker !== '`' && marker !== '~') return null

  let length = 0
  while (trimmed[length] === marker) length += 1
  if (length < 3) return null

  return { marker, length }
}

function closesFence(open: Fence, candidate: Fence, line: string): boolean {
  if (candidate.marker !== open.marker) return false
  if (candidate.length < open.length) return false
  // A closing fence carries no info string: ```ts opens, ``` closes.
  return line.trimStart().slice(candidate.length).trim() === ''
}

/**
 * The line a `---` block at the top of the file closes on, or null.
 *
 * Null covers both ways there is no block: a file that does not open with
 * `---`, and an opening `---` that is never closed — which is a horizontal
 * rule followed by a note, not frontmatter waiting for its end.
 *
 * Exported because where the frontmatter stops is one question with one
 * answer. Rewriting a key in a note asked it separately for a while, and the
 * two agreed only for as long as nobody edited either of them.
 */
export function frontmatterEnd(lines: readonly string[]): number | null {
  if (lines[0]?.trim() !== '---') return null
  for (let at = 1; at < lines.length; at += 1) {
    const line = lines[at]?.trim()
    if (line === '---' || line === '...') return at
  }
  return null
}

/**
 * A `---` block at the very top of the file, parsed as YAML.
 *
 * Anything that is not a plain mapping — a list, a bare string, or YAML that
 * does not parse at all — is treated as no frontmatter rather than an error.
 * The body still starts after the block: unreadable frontmatter is not body.
 */
function readFrontmatter(lines: readonly string[]): {
  data: Record<string, unknown> | null
  bodyStart: number
} {
  const closing = frontmatterEnd(lines)
  if (closing === null) return { data: null, bodyStart: 0 }

  let parsed: unknown
  try {
    parsed = parseYaml(lines.slice(1, closing).join('\n'))
  } catch {
    return { data: null, bodyStart: closing + 1 }
  }

  const isMapping = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  return { data: isMapping ? (parsed as Record<string, unknown>) : null, bodyStart: closing + 1 }
}

function frontmatterTitle(data: Record<string, unknown> | null): string | null {
  const title = data?.['title']
  return typeof title === 'string' && title.trim() !== '' ? title.trim() : null
}

function headingText(raw: string | undefined): string {
  return (raw ?? '').replace(CLOSING_HASHES, '').trim()
}

function readLink(inner: string, line: number): WikiLink | null {
  const pipe = inner.indexOf('|')
  const alias = pipe === -1 ? null : inner.slice(pipe + 1).trim()
  const beforeAlias = pipe === -1 ? inner : inner.slice(0, pipe)

  const hash = beforeAlias.indexOf('#')
  const heading = hash === -1 ? null : beforeAlias.slice(hash + 1).trim()
  const target = wikiLinkTarget(inner)

  // `[[#Heading]]` is a link within this note; `[[]]` is nothing at all.
  if (target === '' && heading === null) return null

  return {
    target,
    heading: heading === null || heading === '' ? null : heading,
    alias: alias === null || alias === '' ? null : alias,
    line,
  }
}

/**
 * The line the note itself starts on: 0, or just past a closed frontmatter block.
 *
 * Exported so that counting the words in a note does not need a second opinion
 * about where the frontmatter ends. There is one rule for that and it is above.
 */
export function bodyStartOf(text: string): number {
  return readFrontmatter(text.split(/\r?\n/)).bodyStart
}

export function parseNote(text: string, fallbackTitle: string): ParsedNote {
  const lines = text.split(/\r?\n/)
  const { data: frontmatter, bodyStart } = readFrontmatter(lines)

  const headings: Heading[] = []
  const links: WikiLink[] = []
  const tasks: Task[] = []
  const tags = new Set<string>()

  let openFence: Fence | null = null

  for (let i = bodyStart; i < lines.length; i += 1) {
    const line = lines[i]
    if (line === undefined) continue
    const lineNumber = i + 1

    const fence = fenceAt(line)
    if (openFence !== null) {
      if (fence !== null && closesFence(openFence, fence, line)) openFence = null
      continue
    }
    if (fence !== null) {
      openFence = fence
      continue
    }

    // Everything below here is outside a code fence. A `#comment` in a shell
    // snippet is not a tag, `[[this]]` in a code block is an example rather
    // than a link, and a `# heading` in either is neither.

    const heading = HEADING.exec(line)
    if (heading !== null) {
      headings.push({
        level: heading[1]?.length ?? 1,
        text: headingText(heading[2]),
        line: lineNumber,
      })
    }

    const task = TASK.exec(line)
    if (task !== null) {
      tasks.push({
        text: task[2]?.trim() ?? '',
        done: task[1]?.toLowerCase() === 'x',
        line: lineNumber,
      })
    }

    LINK.lastIndex = 0
    let link = LINK.exec(line)
    while (link !== null) {
      const inner = link[1]
      if (inner !== undefined) {
        const parsed = readLink(inner, lineNumber)
        if (parsed !== null) links.push(parsed)
      }
      link = LINK.exec(line)
    }

    TAG.lastIndex = 0
    let tag = TAG.exec(line)
    while (tag !== null) {
      const name = tag[1]
      // `#2026` is a number someone wrote down, not a tag.
      if (name !== undefined && !/^\d+$/.test(name)) tags.add(name)
      tag = TAG.exec(line)
    }
  }

  const firstHeading = headings.find((entry) => entry.text !== '')

  return {
    title: frontmatterTitle(frontmatter) ?? firstHeading?.text ?? fallbackTitle,
    frontmatter,
    headings,
    links,
    tasks,
    tags: [...tags],
  }
}
