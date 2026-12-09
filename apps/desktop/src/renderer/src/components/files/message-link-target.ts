export type MessageLinkTarget =
  | { kind: 'web'; url: string }
  | { kind: 'file'; path: string; line?: number }

// Require alphabetic file extensions (no hyphens/leading digits) so model/version slugs like `codex/gpt-6.1-terra` are not linked.
export const PLAIN_TEXT_LINK_RE =
  /\[([^\]\n]+)\]\(([^)\n]+)\)|((?<![\w/])cowoo-thread:[\w-]+\/[\w-]+|(?:https?:\/\/|file:\/\/)[^\s<>`]+|(?<![\w@/])(?:[A-Za-z]:[\\/]|(?:~|\.{1,2})?\/|[\w.-]+\/)[^\s<>`[\]()，。；！？]+\.[A-Za-z][A-Za-z0-9]{0,11}(?![A-Za-z0-9_-])(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)/gi

const INLINE_CODE_FILE_PATH_RE =
  /^[^\s]+[\\/][\w.-]+\.[A-Za-z][A-Za-z0-9]{0,11}(?::\d+(?::\d+)?|#L\d+)?$/i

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
    if (/^file:/i.test(href)) {
      const url = new URL(href)
      if (url.hostname && url.hostname !== 'localhost') return null
      path = url.pathname + url.hash
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1)
    } else if (
      /^[a-z][a-z\d+.-]*:/i.test(href) &&
      !/^[a-z]:[\\/]/i.test(href) &&
      !/^[\w.-]+\.[\w-]+:\d+(?::\d+)?$/.test(href)
    )
      return null
    const location = path.match(/(?:#L(\d+)(?:C\d+)?(?:-L?\d+)?|:(\d+)(?::\d+)?)$/i)
    if (location) path = path.slice(0, location.index)
    else path = path.split('#')[0] ?? ''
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
    return { kind: 'file', path, ...(location ? { line: Number(location[1] ?? location[2]) } : {}) }
  } catch {
    return null
  }
}
