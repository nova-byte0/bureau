import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import type { SyntaxNodeRef } from '@lezer/common'
import { tags } from '@lezer/highlight'

/**
 * Live preview: the note looks like what it says while you are still writing it.
 *
 * The rule everything here follows is that the line your cursor is on shows its
 * raw markdown, and every other line shows the result. That is what makes it
 * feel like a document rather than a form: you can always see and edit the real
 * text, but only where you are actually working.
 *
 * Nothing here rewrites the file. Decorations are a view over the same
 * characters that are on disk.
 */

const MONOSPACE = "ui-monospace, 'Cascadia Mono', Consolas, monospace"

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.7em', fontWeight: '600', lineHeight: '1.3' },
  { tag: tags.heading2, fontSize: '1.4em', fontWeight: '600', lineHeight: '1.3' },
  { tag: tags.heading3, fontSize: '1.2em', fontWeight: '600' },
  { tag: tags.heading4, fontSize: '1.05em', fontWeight: '600' },
  { tag: tags.heading5, fontWeight: '600' },
  { tag: tags.heading6, fontWeight: '600', opacity: '0.8' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', opacity: '0.6' },
  { tag: tags.link, color: 'var(--accent)' },
  { tag: tags.url, color: 'var(--ink-quiet)' },
  { tag: tags.monospace, fontFamily: MONOSPACE, fontSize: '0.9em' },
  { tag: tags.quote, color: 'var(--ink-quiet)', fontStyle: 'italic' },
  // The syntax characters themselves, on the line you are editing.
  { tag: tags.processingInstruction, color: 'var(--ink-quiet)', fontWeight: '400' },
  { tag: tags.contentSeparator, color: 'var(--ink-quiet)' },
])

/** Marks that are noise once you are not editing the line they sit on. */
const HIDDEN_MARKS = new Set([
  'HeaderMark',
  'EmphasisMark',
  'CodeMark',
  'StrikethroughMark',
  'QuoteMark',
  'LinkMark',
  'URL',
  'WikiLinkMark',
])

const HIDE = Decoration.replace({})

/** A `- [ ]` drawn as a box you can tick. */
class CheckboxWidget extends WidgetType {
  readonly done: boolean
  readonly from: number
  readonly to: number

  constructor(done: boolean, from: number, to: number) {
    super()
    this.done = done
    this.from = from
    this.to = to
  }

  override eq(other: CheckboxWidget): boolean {
    // Position matters as much as state: a reused widget holding stale
    // coordinates would tick the wrong line.
    return other.done === this.done && other.from === this.from && other.to === this.to
  }

  override toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('span')
    box.className = this.done ? 'cm-md-task cm-md-task--done' : 'cm-md-task'
    box.textContent = this.done ? '✓' : ''
    box.setAttribute('role', 'checkbox')
    box.setAttribute('aria-checked', this.done ? 'true' : 'false')
    box.setAttribute('tabindex', '-1')

    const toggle = (event: Event): void => {
      // On mousedown rather than click, and cancelled, so the cursor never
      // lands on the line. Landing there would reveal the raw `[ ]` at the
      // exact moment you wanted to see a tick.
      event.preventDefault()
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: this.done ? '[ ]' : '[x]' },
      })
    }
    box.addEventListener('mousedown', toggle)

    return box
  }
}

/**
 * The frontmatter block at the very top of a note, if there is one.
 *
 * Markdown has no idea this is metadata. A `---`, some text, and another `---`
 * is a horizontal rule followed by a paragraph followed by — because a
 * paragraph with `---` under it is a setext heading — one enormous title. That
 * is exactly what a note with frontmatter looked like: four lines of YAML
 * rendered larger than the note's own heading, above the note's own heading.
 *
 * Found by reading lines rather than by asking the syntax tree, because the
 * tree is where the misunderstanding is.
 */
export function frontMatterRange(state: EditorState): { from: number; to: number } | null {
  const { doc } = state
  if (doc.lines < 2) return null
  if (doc.line(1).text.trim() !== '---') return null

  // A cap, so a note that opens with a rule and never closes one does not turn
  // the whole document into metadata.
  const limit = Math.min(doc.lines, 40)
  for (let number = 2; number <= limit; number += 1) {
    const line = doc.line(number)
    if (line.text.trim() === '---') return { from: doc.line(1).from, to: line.to }
  }
  return null
}

/** Lines the selection touches, which keep showing their raw markdown. */
function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>()
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(range.to).number
    for (let line = first; line <= last; line += 1) lines.add(line)
  }
  return lines
}

/**
 * The decorations for one span of the document.
 *
 * Split out from the view plugin so it can be tested: it needs only an
 * EditorState, which exists perfectly well without a browser.
 */
export function decorationsFor(state: EditorState, from: number, to: number): Range<Decoration>[] {
  const found: Range<Decoration>[] = []
  const { doc } = state

  /** Is the selection inside, or against the edge of, this span? */
  const touched = (start: number, end: number): boolean =>
    state.selection.ranges.some((range) => range.from <= end && range.to >= start)

  /**
   * What has to be touched for a mark to show itself: the element it belongs
   * to, clipped to its own line.
   *
   * Per element rather than per line, because editing one word of a paragraph
   * should not un-render every other bold word in it. Clipped to the line so a
   * multi-line blockquote reveals only the `>` you are actually working on.
   */
  const revealScope = (node: SyntaxNodeRef): { start: number; end: number } => {
    const line = doc.lineAt(node.from)
    const parent = node.node.parent
    if (parent === null) return { start: node.from, end: node.to }
    return { start: Math.max(parent.from, line.from), end: Math.min(parent.to, line.to) }
  }

  const decorateLines = (from: number, to: number, className: string): void => {
    const first = doc.lineAt(from).number
    const last = doc.lineAt(to).number
    for (let number = first; number <= last; number += 1) {
      const line = doc.line(number)
      found.push(Decoration.line({ class: className }).range(line.from))
    }
  }

  // Before anything the tree says: frontmatter is metadata, not prose, and is
  // drawn small and quiet rather than as the heading markdown mistook it for.
  const front = frontMatterRange(state)
  if (front !== null && front.from < to && front.to > from) {
    decorateLines(front.from, front.to, 'cm-md-front-line')
    found.push(Decoration.mark({ class: 'cm-md-front' }).range(front.from, front.to))
  }

  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name === 'Blockquote') {
        decorateLines(node.from, node.to, 'cm-md-quote')
        return
      }
      if (node.name === 'FencedCode') {
        decorateLines(node.from, node.to, 'cm-md-fence')
        return
      }
      if (node.name === 'InlineCode') {
        found.push(Decoration.mark({ class: 'cm-md-inline-code' }).range(node.from, node.to))
        return
      }
      if (node.name === 'TaskMarker') {
        const scope = revealScope(node)
        if (touched(scope.start, scope.end)) return
        const done = doc.sliceString(node.from, node.to).toLowerCase().includes('x')
        found.push(
          Decoration.replace({ widget: new CheckboxWidget(done, node.from, node.to) }).range(
            node.from,
            node.to,
          ),
        )
        return
      }
      if (HIDDEN_MARKS.has(node.name)) {
        const scope = revealScope(node)
        if (touched(scope.start, scope.end)) return
        let end = node.to
        // The space after `##` is part of the syntax, not the heading.
        if (node.name === 'HeaderMark' && doc.sliceString(end, end + 1) === ' ') end += 1
        if (end > node.from) found.push(HIDE.range(node.from, end))
      }
    },
  })

  return found
}

function buildDecorations(view: EditorView): DecorationSet {
  const found: Range<Decoration>[] = []
  for (const visible of view.visibleRanges) {
    found.push(...decorationsFor(view.state, visible.from, visible.to))
  }
  // Sorted on the way in: line decorations and replacements interleave.
  return Decoration.set(found, true)
}

class LivePreviewPlugin {
  decorations: DecorationSet

  constructor(view: EditorView) {
    this.decorations = buildDecorations(view)
  }

  update(update: ViewUpdate): void {
    // Selection matters as much as the text: moving the cursor onto a line is
    // what reveals its markdown again.
    if (update.docChanged || update.selectionSet || update.viewportChanged) {
      this.decorations = buildDecorations(update.view)
    }
  }
}

const livePreviewPlugin = ViewPlugin.fromClass(LivePreviewPlugin, {
  decorations: (plugin) => plugin.decorations,
})

const livePreviewTheme = EditorView.theme({
  '.cm-md-quote': {
    borderLeft: '3px solid var(--rule)',
    paddingLeft: '0.75rem',
  },
  '.cm-md-fence': {
    backgroundColor: 'var(--rule)',
    fontFamily: MONOSPACE,
    fontSize: '0.9em',
  },
  '.cm-md-inline-code': {
    backgroundColor: 'var(--rule)',
    borderRadius: '3px',
    padding: '0.1em 0.3em',
  },
  '.cm-md-task': {
    cursor: 'pointer',
    display: 'inline-block',
    width: '1em',
    height: '1em',
    marginRight: '0.4em',
    border: '1px solid var(--ink-quiet)',
    borderRadius: '3px',
    fontSize: '0.85em',
    lineHeight: '1em',
    textAlign: 'center',
    color: 'var(--accent)',
    verticalAlign: 'baseline',
  },
  '.cm-md-task--done': {
    borderColor: 'var(--accent)',
  },
  /*
   * The !important is load-bearing and not laziness. The syntax highlighter has
   * already decided this block is a heading and sized it accordingly; this is
   * the same specificity arriving later, and without it the frontmatter stays
   * enormous. The alternative is teaching the markdown parser about
   * frontmatter, which is a dependency or a block-parser extension for a
   * four-line cosmetic problem.
   */
  '.cm-md-front': {
    fontSize: '0.78em !important',
    fontWeight: '400 !important',
    fontFamily: MONOSPACE,
    color: 'var(--ink-quiet)',
  },
  '.cm-md-front-line': {
    lineHeight: '1.45',
  },
})

export function livePreview(): Extension {
  return [syntaxHighlighting(markdownHighlight), livePreviewPlugin, livePreviewTheme]
}

/**
 * The url a click landed on, or null.
 *
 * Walks up from the clicked position: a bare url is its own node, a
 * `[text](url)` link carries the url as a child.
 */
export function urlAt(state: EditorState, pos: number): string | null {
  let node = syntaxTree(state).resolveInner(pos, 1)
  for (;;) {
    if (node.name === 'URL' || node.name === 'Autolink') {
      const raw = state.doc.sliceString(node.from, node.to)
      // An autolink is written <http://...>; the brackets are not part of it.
      return raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw
    }
    if (node.name === 'Link') {
      const url = node.getChild('URL')
      return url === null ? null : state.doc.sliceString(url.from, url.to)
    }
    const parent = node.parent
    if (parent === null) return null
    node = parent
  }
}

/**
 * Follow a link on click, unless you were already editing that line.
 *
 * Same rule as the rest of live preview: a rendered line behaves like a
 * document, the line under your cursor behaves like text. So clicking a link
 * elsewhere opens it, and clicking one on the line you are writing just puts
 * the cursor where you clicked.
 */
export function followLinks(open: (url: string) => void): Extension {
  return EditorView.domEventHandlers({
    click: (event, view) => {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos === null) return false

      // Read before the click moves the cursor, so this is where you *were*.
      if (activeLines(view.state).has(view.state.doc.lineAt(pos).number)) return false

      const url = urlAt(view.state, pos)
      if (url === null) return false

      event.preventDefault()
      open(url)
      return true
    },
  })
}
