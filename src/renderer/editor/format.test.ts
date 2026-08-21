import { describe, expect, it } from 'vitest'
import { togglePrefix, toggleWrap } from './format'

describe('toggleWrap', () => {
  it('wraps a selection', () => {
    expect(toggleWrap('bold', '**')).toBe('**bold**')
  })

  it('unwraps a selection that is already wrapped', () => {
    expect(toggleWrap('**bold**', '**')).toBe('bold')
  })

  it('leaves the cursor somewhere useful when nothing is selected', () => {
    expect(toggleWrap('', '**')).toBe('****')
  })

  it('makes bold text italic as well, rather than un-bolding it', () => {
    // The trap: '**bold**' starts and ends with '*', so a naive unwrap would
    // turn bold into italic instead of adding emphasis.
    expect(toggleWrap('**bold**', '*')).toBe('***bold***')
  })

  it('still unwraps genuinely italic text', () => {
    expect(toggleWrap('*soft*', '*')).toBe('soft')
  })

  it('handles inline code', () => {
    expect(toggleWrap('npm test', '`')).toBe('`npm test`')
    expect(toggleWrap('`npm test`', '`')).toBe('npm test')
  })

  it('does not mistake a single marker for a wrapped pair', () => {
    expect(toggleWrap('*', '*')).toBe('***')
  })

  it('keeps inner text intact when unwrapping', () => {
    expect(toggleWrap('**two words here**', '**')).toBe('two words here')
  })
})

describe('togglePrefix', () => {
  it('adds a prefix to a plain line', () => {
    expect(togglePrefix('a thought', '# ')).toBe('# a thought')
  })

  it('removes the prefix the line already has', () => {
    expect(togglePrefix('# a thought', '# ')).toBe('a thought')
  })

  it('swaps one block prefix for another rather than stacking them', () => {
    expect(togglePrefix('- a thought', '# ')).toBe('# a thought')
    expect(togglePrefix('# a thought', '- ')).toBe('- a thought')
  })

  it('turns a bullet into a task', () => {
    expect(togglePrefix('- call the bank', '- [ ] ')).toBe('- [ ] call the bank')
  })

  it('removes a task marker, ticked or not', () => {
    expect(togglePrefix('- [ ] call the bank', '- [ ] ')).toBe('call the bank')
    expect(togglePrefix('- [x] call the bank', '- [ ] ')).toBe('- [ ] call the bank')
  })

  it('replaces a deeper heading with the one asked for', () => {
    expect(togglePrefix('### deep', '# ')).toBe('# deep')
  })

  it('recognises other bullet characters', () => {
    expect(togglePrefix('* starred', '- ')).toBe('- starred')
    expect(togglePrefix('+ plussed', '# ')).toBe('# plussed')
  })

  it('works on an empty line', () => {
    expect(togglePrefix('', '- ')).toBe('- ')
  })

  it('leaves a line that only looks like a prefix alone', () => {
    // No trailing space, so it is a word beginning with a hash, not a heading.
    expect(togglePrefix('#hashtag', '# ')).toBe('# #hashtag')
  })
})
