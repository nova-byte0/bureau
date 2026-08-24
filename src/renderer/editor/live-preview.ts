import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import type { SyntaxNodeRef } from '@lezer/common'
import { tags } from '@lezer/highlight'
import { attachmentUrl, sameDay } from '../../shared/types'
import { touchesSelection } from './selection'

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
  { tag: tags.processingInstruction, color: 'var(--ink-quiet)', fontWeight: '400' },
  { tag: tags.contentSeparator, color: 'var(--ink-quiet)' },
])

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
      event.preventDefault()
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: this.done ? '[ ]' : '[x]' },
      })
    }
    box.addEventListener('mousedown', toggle)

    return box
  }
}

export function frontMatterRange(state: EditorState): { from: number; to: number } | null {
  const { doc } = state
  if (doc.lines < 2) return null
  if (doc.line(1).text.trim() !== '---') return null

  const limit = Math.min(doc.lines, 40)
  for (let number = 2; number <= limit; number += 1) {
    const line = doc.line(number)
    if (line.text.trim() === '---') return { from: doc.line(1).from, to: line.to }
  }
  return null
}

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

export function editedAnchor(
  state: EditorState,
  front: { from: number; to: number } | null,
): { at: number; side: number } | null {
  const { doc } = state
  let number = front === null ? 1 : doc.lineAt(front.to).number + 1
  while (number <= doc.lines && doc.line(number).text.trim() === '') number += 1
  if (number > doc.lines) return null

  const line = doc.line(number)
  if (/^#{1,6}\s/.test(line.text)) return { at: line.to, side: 1 }
  return { at: line.from, side: -1 }
}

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
    line.setAttribute('aria-hidden', 'true')
    return line
  }

  override ignoreEvent(): boolean {
    return true
  }
}

export const noteField = StateField.define<string>({
  create: () => '',
  update: (value) => value,
})

export interface DrawnImage {
  readonly from: number
  readonly to: number
  readonly url: string
  readonly alt: string
}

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

export function altTextOf(line: string): string {
  return /^!\[([^\]]*)\]/.exec(line)?.[1]?.trim() ?? ''
}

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
    picture.alt = this.alt
    frame.append(picture)
    return frame
  }
}

export function blockDecorationsFor(state: EditorState): Range<Decoration>[] {
  const found: Range<Decoration>[] = []

  const front = frontMatterRange(state)
  if (front !== null && !touchesSelection(state, front.from, front.to)) {
    found.push(Decoration.replace({ block: true }).range(front.from, front.to))
  }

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

// Block decorations MUST come from a state field, never a view plugin.
// CodeMirror throws mid-DOM-update if they do, and the symptom is not an error
// message but a frozen caret. A plugin sees only the viewport, so anything that
// changes document height has to come from state.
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

function insideLink(node: SyntaxNodeRef): boolean {
  const parent = node.node.parent
  return parent !== null && (parent.name === 'Link' || parent.name === 'Image')
}

function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>()
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(range.to).number
    for (let line = first; line <= last; line += 1) lines.add(line)
  }
  return lines
}

export function decorationsFor(state: EditorState, from: number, to: number): Range<Decoration>[] {
  const found: Range<Decoration>[] = []
  const { doc } = state

  const touched = (start: number, end: number): boolean => touchesSelection(state, start, end)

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

  const front = frontMatterRange(state)
  const hidden = front !== null && !touched(front.from, front.to) ? front : null
  if (front !== null && hidden === null && front.from < to && front.to > from) {
    decorateLines(front.from, front.to, 'cm-md-front-line')
    found.push(Decoration.mark({ class: 'cm-md-front' }).range(front.from, front.to))
  }

  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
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
      if (node.name === 'URL' && !insideLink(node)) return

      if (HIDDEN_MARKS.has(node.name)) {
        const scope = revealScope(node)
        if (touched(scope.start, scope.end)) return
        let end = node.to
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
  return Decoration.set(found, true)
}

class LivePreviewPlugin {
  decorations: DecorationSet

  constructor(view: EditorView) {
    this.decorations = buildDecorations(view)
  }

  update(update: ViewUpdate): void {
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
  '.cm-md-front': {
    fontSize: '0.78em !important',
    fontWeight: '400 !important',
    fontFamily: MONOSPACE,
    color: 'var(--ink-quiet)',
  },
  '.cm-md-front-line': {
    lineHeight: '1.45',
  },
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

export function urlAt(state: EditorState, pos: number): string | null {
  let node = syntaxTree(state).resolveInner(pos, 1)
  for (;;) {
    if (node.name === 'URL' || node.name === 'Autolink') {
      const raw = state.doc.sliceString(node.from, node.to)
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

export function followLinks(open: (url: string) => void): Extension {
  return EditorView.domEventHandlers({
    click: (event, view) => {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos === null) return false

      if (activeLines(view.state).has(view.state.doc.lineAt(pos).number)) return false

      const url = urlAt(view.state, pos)
      if (url === null) return false

      event.preventDefault()
      open(url)
      return true
    },
  })
}
