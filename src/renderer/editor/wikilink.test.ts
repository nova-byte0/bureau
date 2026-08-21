import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { wikiLinkTarget } from '../../shared/types'
import { wikiLinkAt, wikiLinkSyntax } from './wikilink'

function stateFor(doc: string, cursor = 0): EditorState {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage, extensions: [wikiLinkSyntax] })],
  })
  ensureSyntaxTree(state, doc.length, 5000)
  return state
}

/** Every span the parser decided was a wikilink. */
function wikiLinks(doc: string): string[] {
  const state = stateFor(doc)
  const found: string[] = []
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'WikiLink') found.push(doc.slice(node.from, node.to))
    },
  })
  return found
}

describe('the wikilink syntax', () => {
  it('recognises a plain link', () => {
    expect(wikiLinks('see [[Weekly review]] later')).toEqual(['[[Weekly review]]'])
  })

  it('recognises several on a line', () => {
    expect(wikiLinks('[[One]] and [[Two]]')).toEqual(['[[One]]', '[[Two]]'])
  })

  it('recognises the alias and heading forms', () => {
    expect(wikiLinks('[[Target#Heading|shown]]')).toEqual(['[[Target#Heading|shown]]'])
  })

  it('is not fooled by a markdown link', () => {
    expect(wikiLinks('[ordinary](http://example.invalid)')).toEqual([])
  })

  it('ignores an unclosed link', () => {
    expect(wikiLinks('see [[Weekly review and then nothing')).toEqual([])
  })

  it('does not let a link span lines', () => {
    expect(wikiLinks('see [[Weekly\nreview]]')).toEqual([])
  })

  it('ignores an empty link', () => {
    expect(wikiLinks('[[]]')).toEqual([])
  })

  it('treats a link inside a code fence as an example, not a link', () => {
    const doc = ['```', '[[NotALink]]', '```', '', '[[RealLink]]'].join('\n')
    expect(wikiLinks(doc)).toEqual(['[[RealLink]]'])
  })

  it('treats a link inside inline code as an example too', () => {
    expect(wikiLinks('write `[[NotALink]]` to link')).toEqual([])
  })
})

describe('wikiLinkAt', () => {
  it('finds the target from inside the link', () => {
    const doc = 'see [[Weekly review]] later'
    expect(wikiLinkAt(stateFor(doc), 10)).toBe('Weekly review')
  })

  it('drops the heading part, which does not name a file', () => {
    const doc = 'see [[Weekly review#Monday]] later'
    expect(wikiLinkAt(stateFor(doc), 10)).toBe('Weekly review')
  })

  it('drops the alias part', () => {
    const doc = 'see [[Weekly review|last week]] later'
    expect(wikiLinkAt(stateFor(doc), 10)).toBe('Weekly review')
  })

  it('keeps a path-style target whole', () => {
    const doc = 'see [[projects/Kickoff]] later'
    expect(wikiLinkAt(stateFor(doc), 12)).toBe('projects/Kickoff')
  })

  it('returns null in ordinary prose', () => {
    expect(wikiLinkAt(stateFor('nothing here at all'), 5)).toBeNull()
  })

  it('returns null for a link that is only a heading jump', () => {
    expect(wikiLinkAt(stateFor('[[#Later]]'), 4)).toBeNull()
  })
})

describe('wikiLinkTarget', () => {
  it('takes the name and nothing else', () => {
    expect(wikiLinkTarget('Weekly review')).toBe('Weekly review')
    expect(wikiLinkTarget('Weekly review#Monday')).toBe('Weekly review')
    expect(wikiLinkTarget('Weekly review|last week')).toBe('Weekly review')
    expect(wikiLinkTarget('Weekly review#Monday|last week')).toBe('Weekly review')
  })

  it('trims what is left', () => {
    expect(wikiLinkTarget('  Weekly review  | shown')).toBe('Weekly review')
  })

  it('is empty for a jump within the same note', () => {
    expect(wikiLinkTarget('#Later')).toBe('')
  })
})
