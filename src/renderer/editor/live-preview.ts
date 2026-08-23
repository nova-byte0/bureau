import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import type { SyntaxNodeRef } from '@lezer/common'
import { tags } from '@lezer/highlight'
import { attachmentUrl, sameDay } from '../../shared/types'
import { touchesSelection } from './selection'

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

/**
 * When the open file was last written, as the filesystem reports it.
 *
 * A state field rather than a prop baked into the extension, because it
 * changes while the editor is alive — every save moves it — and rebuilding the
 * editor to tell it the time would throw away the undo history.
 */
export const setEditedAt = StateEffect.define<number | null>()

export const editedAtField = StateField.define<number | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setEditedAt)) return effect.value
    }
    return value
  },
})

/**
 * The last-edited line, in the words you would use rather than a timestamp.
 *
 * Today and yesterday are named instead of dated, because "yesterday at 4pm"
 * is a thing you can picture and "2026-08-20 16:12" is a thing you have to
 * work out. Older than that and the date is the useful part; older than a
 * year and the year is too.
 */
export function editedLabel(editedAt: number, now: Date): string {
  const when = new Date(editedAt)
  if (Number.isNaN(when.getTime())) return ''

  const at = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

  if (sameDay(when, now)) return `Edited today at ${at}`

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(when, yesterday)) return `Edited yesterday at ${at}`

  if (when.getFullYear() === now.getFullYear()) {
    return `Edited ${when.toLocaleDateString([], { day: 'numeric', month: 'long' })} at ${at}`
  }
  return `Edited ${when.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}`
}

/** The line under the note's own title, or the top if it has no title. */
export function editedAnchor(
  state: EditorState,
  front: { from: number; to: number } | null,
): { at: number; side: number } | null {
  const { doc } = state
  let number = front === null ? 1 : doc.lineAt(front.to).number + 1
  while (number <= doc.lines && doc.line(number).text.trim() === '') number += 1
  if (number > doc.lines) return null

  const line = doc.line(number)
  // Under the heading when there is one, above the first line when there is
  // not. Either way it reads as the note's own subtitle rather than as a
  // banner bolted to the top of the window.
  if (/^#{1,6}\s/.test(line.text)) return { at: line.to, side: 1 }
  return { at: line.from, side: -1 }
}

/** Drawn, never written. The file says nothing about when it was edited. */
class EditedWidget extends WidgetType {
  readonly label: string

  constructor(label: string) {
    super()
    this.label = label
  }

  override eq(other: EditedWidget): boolean {
    return other.label === this.label
  }

  override toDOM(): HTMLElement {
    const line = document.createElement('div')
    line.className = 'cm-md-edited'
    line.textContent = this.label
    // Not part of the text, so not part of what a screen reader reads out as
    // the note, and never something a selection can pick up.
    line.setAttribute('aria-hidden', 'true')
    return line
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/**
 * Which note is open, so a link written relative to it can be resolved.
 *
 * A field rather than an argument because the decision about what to draw is
 * a pure function of the state, and the note's own path is part of what that
 * decision needs. Set once when the editor is built: App remounts the editor
 * with a key when a different note is opened, so it never changes underneath.
 */
export const noteField = StateField.define<string>({
  create: () => '',
  update: (value) => value,
})

/** A picture in the note, and the URL to fetch it from. */
export interface DrawnImage {
  readonly from: number
  readonly to: number
  readonly url: string
  readonly alt: string
}

/**
 * The pictures to draw, and where.
 *
 * **Only an image alone on its line.** An image in the middle of a sentence
 * stays as text, and that is a decision rather than an oversight: a picture
 * changes the height of the document, block decorations are the only kind
 * CodeMirror will take for that, and a block decoration has to cover whole
 * lines. Drawing one inside a paragraph would mean an inline widget whose
 * height the editor has not accounted for — which is the same class of bug as
 * the one that cost this project a day, arriving by a different door.
 *
 * A line the selection touches is left as raw markdown, which is the rule the
 * whole of live preview follows: the line you are on is text, every other line
 * is the result.
 *
 * Remote images are not drawn, because `attachmentUrl` refuses anything with a
 * scheme on it. That is M4's best privacy property holding now that a note can
 * hold a picture: the tracking pixel in a pasted signature is never fetched.
 */
export function drawnImages(state: EditorState): readonly DrawnImage[] {
  const note = state.field(noteField, false) ?? ''
  if (note === '') return []

  const found: DrawnImage[] = []
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== 'Image') return
      const line = state.doc.lineAt(node.from)
      if (node.from !== line.from || node.to !== line.to) return
      if (touchesSelection(state, line.from, line.to)) return

      const address = node.node.getChild('URL')
      if (address === null) return
      const url = attachmentUrl(note, state.doc.sliceString(address.from, address.to))
      if (url === null) return

      found.push({ from: line.from, to: line.to, url, alt: altTextOf(line.text) })
    },
  })
  return found
}

/** The words between the brackets of `![these](x.png)`, for a screen reader. */
export function altTextOf(line: string): string {
  return /^!\[([^\]]*)\]/.exec(line)?.[1]?.trim() ?? ''
}

/** A picture, drawn in place of the line that refers to it. */
class ImageWidget extends WidgetType {
  readonly url: string
  readonly alt: string

  constructor(url: string, alt: string) {
    super()
    this.url = url
    this.alt = alt
  }

  override eq(other: ImageWidget): boolean {
    return other.url === this.url && other.alt === this.alt
  }

  override toDOM(): HTMLElement {
    const frame = document.createElement('div')
    frame.className = 'cm-md-image'
    const picture = document.createElement('img')
    picture.src = this.url
    // The alt text is the note's own words, and a picture with none is
    // decoration as far as anything reading the note aloud is concerned.
    picture.alt = this.alt
    frame.append(picture)
    return frame
  }
}

/**
 * The three decorations that change how tall the document is.
 *
 * They live in a state field rather than in the view plugin because CodeMirror
 * refuses to take block decorations from a plugin, and says so by throwing. A
 * plugin is handed only the visible range, and a widget or a replacement that
 * changes the height of the document would move the very lines that range was
 * measured from — so the editor stops rather than let the two disagree.
 *
 * That throw is how this arrived: it landed in the middle of a DOM update,
 * and the next thing to run was the code that works out where the caret goes.
 * The caret stayed at the top of the note while the words kept appearing. A
 * state field sees the whole document, which is exactly what a decision about
 * the document's shape needs.
 */
export function blockDecorationsFor(state: EditorState): Range<Decoration>[] {
  const found: Range<Decoration>[] = []

  const front = frontMatterRange(state)
  if (front !== null && !touchesSelection(state, front.from, front.to)) {
    found.push(Decoration.replace({ block: true }).range(front.from, front.to))
  }

  // When the file was last written, drawn under the note's own heading. The
  // field is optional so that a state built without it — every test of
  // everything else here — still works.
  const editedAt = state.field(editedAtField, false) ?? null
  if (editedAt !== null) {
    const spot = editedAnchor(state, front)
    if (spot !== null) {
      found.push(
        Decoration.widget({
          widget: new EditedWidget(editedLabel(editedAt, new Date())),
          block: true,
          side: spot.side,
        }).range(spot.at),
      )
    }
  }

  for (const picture of drawnImages(state)) {
    found.push(
      Decoration.replace({
        widget: new ImageWidget(picture.url, picture.alt),
        block: true,
      }).range(picture.from, picture.to),
    )
  }

  return found
}

/**
 * Recomputed when the text moves, when the cursor moves, or when the file is
 * saved. Nothing else can change either of these two decorations, and a state
 * field that rebuilds itself on every transaction would rebuild a widget on
 * every keystroke of a note that has neither.
 */
const blockDecorations = StateField.define<DecorationSet>({
  create: (state) => Decoration.set(blockDecorationsFor(state), true),
  update(value, transaction) {
    if (
      !transaction.docChanged &&
      transaction.startState.selection.eq(transaction.state.selection) &&
      !transaction.effects.some((effect) => effect.is(setEditedAt))
    ) {
      return value
    }
    return Decoration.set(blockDecorationsFor(transaction.state), true)
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** Is this node the address half of a `[text](url)`, rather than an address on its own? */
function insideLink(node: SyntaxNodeRef): boolean {
  const parent = node.node.parent
  return parent !== null && (parent.name === 'Link' || parent.name === 'Image')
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
  const touched = (start: number, end: number): boolean => touchesSelection(state, start, end)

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

  /*
   * Before anything the tree says: frontmatter is metadata, not prose.
   *
   * Hidden while you are writing, revealed the moment the cursor goes into it
   * — the same rule every other piece of syntax in this file follows, and the
   * one a day of use settled. It makes the note's own title the top of the
   * note, which is what a note looks like everywhere else.
   */
  const front = frontMatterRange(state)
  const hidden = front !== null && !touched(front.from, front.to) ? front : null
  // Only the revealed case is here. Hiding it means replacing several whole
  // lines, which changes the height of the document, and that is a block
  // decoration — see `blockDecorationsFor`, which is where those have to live.
  if (front !== null && hidden === null && front.from < to && front.to > from) {
    decorateLines(front.from, front.to, 'cm-md-front-line')
    found.push(Decoration.mark({ class: 'cm-md-front' }).range(front.from, front.to))
  }

  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      // Nothing inside hidden frontmatter needs decorating, and a widget
      // inside a replaced block is a decoration nobody can see or reach.
      if (hidden !== null && node.from >= hidden.from && node.to <= hidden.to) return false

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
      /*
       * A bare address is its own text.
       *
       * Hiding the URL of `[text](url)` leaves the text behind, which is the
       * whole point. Hiding a bare `https://example.com`, or a plain email
       * address, leaves nothing at all — so the line you wrote quietly loses a
       * word the moment your cursor moves off it. Both arrive as a `URL` node;
       * only one of them has a `Link` above it holding the words to fall back
       * on.
       */
      if (node.name === 'URL' && !insideLink(node)) return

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
    if (
      update.docChanged ||
      update.selectionSet ||
      update.viewportChanged ||
      update.state.field(editedAtField, false) !== update.startState.field(editedAtField, false)
    ) {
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
    borderRadius: '0',
    padding: '0.1em 0.3em',
  },
  '.cm-md-task': {
    cursor: 'pointer',
    display: 'inline-block',
    width: '1em',
    height: '1em',
    marginRight: '0.4em',
    border: '1px solid var(--ink-quiet)',
    borderRadius: '0',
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
  /*
   * A picture stands on the page the way a card stands in a slot: seated on
   * the ground rather than floating, square-cornered like everything else, and
   * held to the width of the writing so a screenshot cannot push the words
   * about. Tall images are capped by height as well, because a phone photograph
   * is three screens long and a note is a thing you scroll through.
   */
  '.cm-md-image': {
    margin: '0.6em 0',
  },
  '.cm-md-image img': {
    display: 'block',
    maxWidth: '100%',
    maxHeight: '60vh',
    borderRadius: '0',
    boxShadow: 'var(--shadow)',
  },
  '.cm-md-edited': {
    fontSize: '0.72em',
    color: 'var(--ink-quiet)',
    marginTop: '-0.35em',
    marginBottom: '0.9em',
  },
})

export function livePreview(editedAt: number | null, noteRelativePath: string): Extension {
  return [
    editedAtField.init(() => editedAt),
    noteField.init(() => noteRelativePath),
    syntaxHighlighting(markdownHighlight),
    blockDecorations,
    livePreviewPlugin,
    livePreviewTheme,
  ]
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
