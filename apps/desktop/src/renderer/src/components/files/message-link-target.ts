export type MessageLinkTarget =
  | { kind: 'web'; url: string }
  | { kind: 'file'; path: string; line?: number; search?: string; hash?: string }

// Require alphabetic file extensions (no hyphens/leading digits) so model/version slugs like `codex/gpt-6.1-terra` are not linked.
export const PLAIN_TEXT_LINK_RE =
  /\[([^\]\n]+)\]\(([^)\n]+)\)|((?<![\w/])cowoo-thread:[\w-]+\/[\w-]+|(?:https?:\/\/|file:\/\/)[^\s<>`]+|(?<![\w@/])(?:[A-Za-z]:[\\/]|(?:~|\.{1,2})?\/|[\w.-]+\/)[^\s<>`[\]()，。；！？]+\.[A-Za-z][A-Za-z0-9]{0,11}(?![A-Za-z0-9_-])(?:#L\d+(?:C\d+)?(?:-L?\d+)?|:\d+(?::\d+)?|(?:\?[^\s<>`[\]()，。；！？#]+)?(?:#[^\s<>`[\]()，。；！？]+)?)?)/gi

const INLINE_CODE_FILE_PATH_RE =
  /^[^\s]+[\\/][\w.-]+\.[A-Za-z][A-Za-z0-9]{0,11}(?::\d+(?::\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?|(?:\?[^\s#]+)?(?:#[^\s]+)?)?$/i

const FILE_LINE_ANCHOR_HASH_RE = /^#L(\d+)(?:C\d+)?(?:-L?\d+)?$/i
const TRAILING_LINE_ANCHOR_RE = /(?:#L(\d+)(?:C\d+)?(?:-L?\d+)?|:(\d+)(?::\d+)?)$/i
const EXT_QUERY_HASH_RE = /(\.[A-Za-z][A-Za-z0-9]{0,11})(\?[^#]*)?(#.*)?$/

export function isInlineCodeFilePath(text: string): boolean {
  return INLINE_CODE_FILE_PATH_RE.test(text)
}

export function messageLinkTarget(href: string, sourceFile?: string): MessageLinkTarget | null {
  if (!href || href.startsWith('#') || Array.from(href).some((char) => char.charCodeAt(0) < 32))
    return null
  try {
    if (/^(?:https?:)?\/\//i.test(href))
      return { kind: 'web', url: new URL(href.startsWith('//') ? `https:${href}` : href).href }

    let path = href
    let line: number | undefined
    let search: string | undefined
    let hash: string | undefined

    if (/^file:/i.test(href)) {
      const url = new URL(href)
      if (url.hostname && url.hostname !== 'localhost') return null
      path = url.pathname
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1)
      search = url.search || undefined
      const lineMatch = url.hash.match(FILE_LINE_ANCHOR_HASH_RE)
      if (lineMatch) line = Number(lineMatch[1])
      else hash = url.hash || undefined
    } else {
      if (
        /^[a-z][a-z\d+.-]*:/i.test(href) &&
        !/^[a-z]:[\\/]/i.test(href) &&
        !/^[\w.-]+\.[\w-]+:\d+(?::\d+)?$/.test(href)
      ) {
        return null
      }
      const location = path.match(TRAILING_LINE_ANCHOR_RE)
      if (location) {
        line = Number(location[1] ?? location[2])
        path = path.slice(0, location.index)
        const queryMatch = path.match(EXT_QUERY_HASH_RE)
        if (queryMatch && queryMatch.index != null && queryMatch[2]) {
          search = queryMatch[2]
          path = path.slice(0, queryMatch.index + queryMatch[1]!.length)
        }
      } else {
        const extMatch = path.match(EXT_QUERY_HASH_RE)
        if (extMatch && extMatch.index != null) {
          path = path.slice(0, extMatch.index + extMatch[1]!.length)
          search = extMatch[2] || undefined
          hash = extMatch[3] || undefined
        } else {
          path = path.split('#')[0] ?? ''
        }
      }
    }

    if (/^file:/i.test(href) || /%[\da-f]{2}/i.test(path)) path = decodeURIComponent(path)
    if (!path || path.includes('\0')) return null
    if (sourceFile && !/^(?:[a-z]:[\\/]|[\\/]|~\/)/i.test(path)) {
      const base = sourceFile.replaceAll('\\', '/').split('/').slice(0, -1)
      const root = sourceFile.startsWith('\\\\') ? 4 : 1
      for (const part of path.replaceAll('\\', '/').split('/')) {
        if (part === '..') {
          if (base.length > root) base.pop()
        } else if (part && part !== '.') base.push(part)
      }
      path = base.join(sourceFile.includes('\\') ? '\\' : '/')
    }
    return {
      kind: 'file',
      path,
      ...(line != null ? { line } : {}),
      ...(search ? { search } : {}),
      ...(hash ? { hash } : {})
    }
  } catch {
    return null
  }
}
