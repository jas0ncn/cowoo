import type { Definition, PhrasingContent } from 'mdast'

export function escapeFeishuMarkdown(text: string): string {
  return text.replace(/[\\*_~`[\]<>#]/g, '\\$&')
}

function encodeDestination(url: string): string {
  const authority = /^https?:\/\/[^/?#]*/i.exec(url)?.[0] ?? ''
  return (
    authority +
    url
      .slice(authority.length)
      .replace(/[\s()*[\]{}\\|`^<>"']/g, (char) =>
        char.charCodeAt(0) > 127
          ? encodeURIComponent(char)
          : '%' + char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')
      )
  )
}

function protectBareUrls(text: string): string {
  return text.replace(
    /(!?)(\bhttps?:\/\/[^\s<>"`\\，。；：！？（）【】]+)/gi,
    (raw, bang: string, candidate: string, offset: number) => {
      let url = candidate.replace(/[.,!?;:]+$/, '')
      const wrapper = ['**', '__', '~~', '*', '_'].find(
        (marker) =>
          text.slice(Math.max(0, offset - marker.length), offset) === marker && url.endsWith(marker)
      )
      if (wrapper) url = url.slice(0, -wrapper.length)
      let parentheses = 0
      let brackets = 0
      for (const char of url) {
        if (char === '(') parentheses++
        if (char === ')') parentheses--
        if (char === '[') brackets++
        if (char === ']') brackets--
      }
      while ((parentheses < 0 && url.endsWith(')')) || (brackets < 0 && url.endsWith(']'))) {
        if (url.endsWith(')')) parentheses++
        else brackets++
        url = url.slice(0, -1)
      }
      if (!wrapper && !/[_~()[\]{}*|^]/.test(url)) return raw
      const parsed = URL.parse(url)
      if (!parsed) return raw
      const host = parsed.host.replace(/[[\]]/g, '')
      const label = parsed.pathname === '/' && !parsed.search && !parsed.hash ? host : host + '/…'
      return (
        (bang ? '\\!' : '') +
        `[${escapeFeishuMarkdown(label)}](${encodeDestination(url)})` +
        candidate.slice(url.length)
      )
    }
  )
}

function repairStrongPunctuation(text: string): string {
  return text.replace(
    /(?<![\\*])\*\*([^*\n]+?)([：:，。！？；、]+)\*\*(?!\*)/gu,
    (match, label: string, punctuation: string) =>
      /\p{Script=Han}/u.test(label) ? `**${label}**${punctuation}` : match
  )
}

function renderProtectedInline(
  node: PhrasingContent,
  source: string,
  definitions: ReadonlyMap<string, Definition>
): string {
  const start = node.position!.start.offset!
  const end = node.position!.end.offset!
  const raw = source.slice(start, end)
  switch (node.type) {
    case 'image':
    case 'imageReference': {
      const key = node.type === 'image' ? node.url : definitions.get(node.identifier)?.url
      if (key && /^img_[\w-]+$/.test(key)) {
        return `![${escapeFeishuMarkdown(node.alt ?? '')}](${key})`
      }
      return escapeFeishuMarkdown(node.alt || 'Image')
    }
    case 'link':
    case 'linkReference': {
      const url = node.type === 'link' ? node.url : definitions.get(node.identifier)?.url
      if (!url) return raw
      const encoded = encodeDestination(url)
      if (raw.startsWith('<')) {
        if (!/[_~()[\]{}*|^]/.test(url)) return raw
        const host = URL.parse(url)?.host.replace(/[[\]]/g, '')
        return host ? `[${host}](${encoded})` : raw
      }
      const labelStart = start + 1
      const labelEnd = node.children.at(-1)?.position?.end.offset ?? labelStart
      const label = renderFeishuInlineRange(
        node.children,
        source,
        definitions,
        labelStart,
        labelEnd,
        false
      )
      if (node.type === 'link' && encoded === url && label === source.slice(labelStart, labelEnd)) {
        return raw
      }
      return `[${label}](${encoded})`
    }
    default:
      return raw
  }
}

export function renderFeishuInlineRange(
  nodes: readonly PhrasingContent[],
  source: string,
  definitions: ReadonlyMap<string, Definition>,
  start: number,
  end: number,
  protectUrls = true
): string {
  const parts: string[] = []
  const addProse = (stop: number) => {
    const text = repairStrongPunctuation(source.slice(start, stop))
    parts.push(protectUrls ? protectBareUrls(text) : text)
  }
  const protect = (node: PhrasingContent) => {
    if (node.type === 'text' || node.type === 'break') return
    if (node.type === 'strong' || node.type === 'emphasis') {
      node.children.forEach(protect)
      return
    }
    addProse(node.position!.start.offset!)
    parts.push(renderProtectedInline(node, source, definitions))
    start = node.position!.end.offset!
  }
  nodes.forEach(protect)
  addProse(end)
  return parts.join('')
}
