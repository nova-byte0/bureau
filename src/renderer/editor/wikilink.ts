import { autocompletion } from '@codemirror/autocomplete'
import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { MarkdownConfig } from '@lezer/markdown'
import { wikiLinkTarget } from '../../shared/types'
import { touchesSelection } from './selection'

const OPEN_BRACKET = 91
const CLOSE_BRACKET = 93
const LINE_FEED = 10

export const wikiLinkSyntax: MarkdownConfig = {
  defineNodes: [
    { name: 'WikiLink', style: tags.link },
    { name: 'WikiLinkMark', style: tags.processingInstruction },
  ],
  parseInline: [
    {
      name: 'WikiLink',
      before: 'Link',
      parse(cx, next, pos) {
        if (next !== OPEN_BRACKET || cx.char(pos + 1) !== OPEN_BRACKET) return -1

        for (let at = pos + 2; at < cx.end; at += 1) {
          const character = cx.char(at)
          if (character === LINE_FEED) return -1
          if (character !== CLOSE_BRACKET || cx.char(at + 1) !== CLOSE_BRACKET) continue
          if (at === pos + 2) return -1

          return cx.addElement(
            cx.elt('WikiLink', pos, at + 2, [
              cx.elt('WikiLinkMark', pos, pos + 2),
              cx.elt('WikiLinkMark', at, at + 2),
            ]),
          )
        }
        return -1
      },
    },
  ],
}

export interface WikiLinkContext {
  readonly isResolved: (target: string) => boolean
  readonly follow: (target: string) => void
  readonly titles: () => readonly string[]
}

const HIDE = Decoration.replace({})

function insideText(state: EditorState, from: number, to: number): string {
  return state.doc.sliceString(from + 2, to - 2)
}

function decorate(view: EditorView, context: WikiLinkContext): DecorationSet {
  const found: Range<Decoration>[] = []
  const { state } = view

  for (const visible of view.visibleRanges) {
    syntaxTree(state).iterate({
      from: visible.from,
      to: visible.to,
      enter: (node) => {
        if (node.name !== 'WikiLink') return

        const inner = insideText(state, node.from, node.to)
        const target = wikiLinkTarget(inner)
        const resolved = target !== '' && context.isResolved(target)

        found.push(
          Decoration.mark({
            class: resolved ? 'cm-wikilink' : 'cm-wikilink cm-wikilink--unwritten',
          }).range(node.from, node.to),
        )

        if (touchesSelection(state, node.from, node.to)) return

        const pipe = inner.indexOf('|')
        if (pipe !== -1) {
          found.push(HIDE.range(node.from + 2, node.from + 2 + pipe + 1))
        }
      },
    })
  }

  return Decoration.set(found, true)
}

function plugin(context: WikiLinkContext): Extension {
  return ViewPlugin.define(
    (view) => ({
      decorations: decorate(view, context),
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = decorate(update.view, context)
        }
      },
    }),
    { decorations: (value) => value.decorations },
  )
}

export function wikiLinkAt(state: EditorState, pos: number): string | null {
  let node = syntaxTree(state).resolveInner(pos, 1)
  for (;;) {
    if (node.name === 'WikiLink') {
      const target = wikiLinkTarget(insideText(state, node.from, node.to))
      return target === '' ? null : target
    }
    const parent = node.parent
    if (parent === null) return null
    node = parent
  }
}

const TYPING_A_LINK = /\[\[[^[\]\n]*$/

function completions(context: WikiLinkContext) {
  return (completion: CompletionContext): CompletionResult | null => {
    const match = completion.matchBefore(TYPING_A_LINK)
    if (match === null) return null

    const titles = context.titles()
    if (titles.length === 0) return null

    return {
      from: match.from + 2,
      options: titles.map((title) => ({ label: title, type: 'text' })),
      validFor: /^[^[\]\n]*$/,
    }
  }
}

const wikiLinkTheme = EditorView.theme({
  '.cm-wikilink': {
    color: 'var(--accent)',
    cursor: 'pointer',
  },
  '.cm-wikilink--unwritten': {
    color: 'var(--ink-quiet)',
    textDecoration: 'underline dotted',
    textUnderlineOffset: '0.2em',
  },
})

export function wikiLinks(context: WikiLinkContext): Extension {
  return [
    plugin(context),
    wikiLinkTheme,
    autocompletion({ override: [completions(context)], icons: false }),
    EditorView.domEventHandlers({
      click: (event, view) => {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos === null) return false
        if (touchesSelection(view.state, pos, pos)) return false

        const target = wikiLinkAt(view.state, pos)
        if (target === null) return false

        event.preventDefault()
        context.follow(target)
        return true
      },
    }),
  ]
}
