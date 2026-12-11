import { expect, it } from 'vitest'
import { formatMarkdownComments } from '@/state/markdown-comments'
import { splitMessageComments } from './message-markdown-comments'

it('recovers ordered chips, multiline comments, and literal delimiters from sent messages', () => {
  const item = {
    id: 'x',
    path: '/repo/doc.md',
    start: 5,
    end: 7,
    quote: 'sample ```\n\nComment: quoted',
    comment: 'first\n\nComment: more',
    anchor: { offset: 12, text: 'sample' }
  }
  const body = 'Review this\n\n```js\ncode\n```'
  const block = formatMarkdownComments([item, { ...item, comment: 'second' }])
  const result = splitMessageComments(body + '\n\n' + block)
  expect(result.text).toBe(body)
  expect(result.comments.map(({ quote, comment }) => [quote, comment])).toEqual([
    [item.quote, item.comment],
    [item.quote, 'second']
  ])
  expect(splitMessageComments(block).text).toBe('')
})

it('recognizes historical comment blocks while preserving ordinary code', () => {
  const block = '```\n/doc.md:26\n\nOriginal quote\n\nComment: AAAA\n```'
  expect(splitMessageComments(block + '\n\n' + block).comments).toHaveLength(2)
  const code = '```\n/doc.md:26\n\nregular snippet\n```'
  expect(splitMessageComments(code)).toEqual({ text: code, comments: [] })
})
