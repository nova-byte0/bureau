import { describe, expect, it } from 'vitest'
import { filesIn, insertion } from './attach'

describe('filesIn', () => {
  const asFile = (name: string): File => ({ name }) as File

  it('has nothing to say about a paste of ordinary text', () => {
    expect(filesIn({ files: [] })).toStrictEqual([])
    expect(filesIn(null)).toStrictEqual([])
  })

  it('is a real array, because a file list never was one', () => {
    const files = filesIn({ files: [asFile('a.png'), asFile('b.png')] })
    expect(files.map((file) => file.name)).toStrictEqual(['a.png', 'b.png'])
  })
})

const ALONE = { before: '', after: '' }

describe('insertion', () => {
  it('puts a single file exactly where the gesture aimed', () => {
    expect(insertion(20, 7, '![a](a.png)', ALONE)).toStrictEqual({
      from: 7,
      insert: '![a](a.png)',
      anchor: 18,
    })
  })

  it('leaves the cursor after what it inserted', () => {
    expect(insertion(0, 0, 'x', ALONE).anchor).toBe(1)
  })

  it('gives each of several files a line of its own', () => {
    expect(insertion(0, 0, '![a](a.png)', ALONE, 3).insert).toBe('![a](a.png)\n')
  })

  it('lands the second of several after the first', () => {
    const first = insertion(0, 0, '![a](a.png)', ALONE, 2)
    expect(insertion(first.insert.length, first.anchor, '![b](b.png)', ALONE, 2).from).toBe(
      first.anchor,
    )
  })

  it('clamps to a note that got shorter while the file was being written', () => {
    expect(insertion(3, 900, 'x', ALONE).from).toBe(3)
    expect(insertion(3, -1, 'x', ALONE).from).toBe(0)
  })

  it('pushes a heading off the line rather than sharing it with a picture', () => {
    expect(insertion(20, 0, '![a](a.png)', { before: '', after: '# Ideas' }).insert).toBe(
      '![a](a.png)\n',
    )
  })

  it('takes a line of its own in the middle of a sentence, on both sides', () => {
    expect(insertion(20, 4, '![a](a.png)', { before: 'see ', after: ' there' }).insert).toBe(
      '\n![a](a.png)\n',
    )
  })

  it('needs no line of its own when there is nothing else on the line', () => {
    expect(insertion(20, 4, '![a](a.png)', { before: '  ', after: '' }).insert).toBe('![a](a.png)')
  })

  it('leaves a file that is not a picture in the sentence, where a link belongs', () => {
    expect(insertion(20, 4, '[notes.pdf](x.pdf)', { before: 'see ', after: ' there' }).insert).toBe(
      '[notes.pdf](x.pdf)',
    )
  })
})
