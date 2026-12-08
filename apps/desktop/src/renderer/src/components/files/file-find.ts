export interface FileFindQuery {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

export interface FileFindResult {
  total: number
  active: number
  truncated: boolean
}

export interface FileFindHandle {
  step(forward: boolean): void
}

export const EMPTY_FIND_QUERY: FileFindQuery = {
  query: '',
  caseSensitive: false,
  wholeWord: false,
  regex: false
}

export const EMPTY_FIND_RESULT: FileFindResult = { total: 0, active: -1, truncated: false }

export const CODE_FIND_LIMIT = 5000
export const MARKDOWN_FIND_LIMIT = 2000

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g

/**
 * Compiles the find query into a global RegExp shared by both viewers so an escape, casing, or
 * whole-word rule behaves identically in rendered markdown and in the CodeMirror source view.
 */
export function compileFindPattern(query: FileFindQuery): RegExp | null {
  if (!query.query) return null
  let source = query.regex ? query.query : query.query.replace(REGEX_SPECIAL, '\\$&')
  if (query.wholeWord) {
    source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
  }
  const flags = `g${query.caseSensitive ? '' : 'i'}u`
  try {
    return new RegExp(source, flags)
  } catch {
    return null
  }
}

export function sameFindQuery(a: FileFindQuery, b: FileFindQuery): boolean {
  return (
    a.query === b.query &&
    a.caseSensitive === b.caseSensitive &&
    a.wholeWord === b.wholeWord &&
    a.regex === b.regex
  )
}
