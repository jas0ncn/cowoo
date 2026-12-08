import { describe, expect, it } from 'vitest'
import { compileFindPattern, sameFindQuery, type FileFindQuery } from './file-find'

const base: FileFindQuery = { query: '', caseSensitive: false, wholeWord: false, regex: false }

function matches(query: Partial<FileFindQuery>, text: string): string[] {
  const pattern = compileFindPattern({ ...base, ...query })
  return pattern ? (text.match(pattern) ?? []) : []
}

describe('compileFindPattern', () => {
  it('returns null for an empty or invalid pattern', () => {
    expect(compileFindPattern(base)).toBeNull()
    expect(compileFindPattern({ ...base, query: '(', regex: true })).toBeNull()
  })

  it('escapes literal regex characters', () => {
    expect(matches({ query: 'a.b' }, 'a.b axb')).toEqual(['a.b'])
  })

  it('ignores case by default and respects case sensitivity', () => {
    expect(matches({ query: 'Foo' }, 'foo FOO')).toEqual(['foo', 'FOO'])
    expect(matches({ query: 'Foo', caseSensitive: true }, 'foo FOO')).toEqual([])
  })

  it('honours whole-word boundaries', () => {
    expect(matches({ query: 'cat', wholeWord: true }, 'cat category cat.')).toEqual(['cat', 'cat'])
  })

  it('keeps regular expressions opt-in', () => {
    expect(matches({ query: 'a+', regex: false }, 'a+ aaa')).toEqual(['a+'])
    expect(matches({ query: 'a+', regex: true }, 'a+ aaa')).toEqual(['a', 'aaa'])
  })
})

describe('sameFindQuery', () => {
  it('compares every field', () => {
    expect(sameFindQuery(base, { ...base })).toBe(true)
    expect(sameFindQuery(base, { ...base, regex: true })).toBe(false)
  })
})
