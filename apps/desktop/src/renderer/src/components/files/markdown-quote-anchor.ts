export interface MarkdownQuoteAnchor {
  offset: number
  text: string
}

export function captureMarkdownQuote(article: Element, range: Range): MarkdownQuoteAnchor {
  const before = document.createRange()
  before.selectNodeContents(article)
  before.setEnd(range.startContainer, range.startOffset)
  return { offset: before.toString().length, text: range.toString() }
}

export function restoreMarkdownQuote(article: Element, anchor: MarkdownQuoteAnchor) {
  const text = article.textContent ?? ''
  if (!anchor.text) return null
  let length = anchor.text.length
  let offset = anchor.offset
  if (!text.startsWith(anchor.text, offset)) {
    const after = text.indexOf(anchor.text, offset)
    const before = text.lastIndexOf(anchor.text, offset)
    offset = before >= 0 && (after < 0 || offset - before <= after - offset) ? before : after
    if (offset < 0) {
      // Selection.toString() inserts layout whitespace between rendered Markdown blocks.
      const chunks = Array.from(text.matchAll(/\s+|[^\s]+/g))
      const normalized = chunks.map(([chunk]) => (/^\s/.test(chunk) ? ' ' : chunk)).join('')
      const needle = anchor.text.replace(/\s+/g, ' ').trim()
      if (!needle) return null
      let normalizedOffset = 0
      let expected = 0
      const offsets: number[] = []
      for (const match of chunks) {
        const size = /^\s/.test(match[0]) ? 1 : match[0].length
        if (match.index <= anchor.offset)
          expected = normalizedOffset + Math.min(size, anchor.offset - match.index)
        for (let i = 0; i < size; i++) offsets.push(match.index + i)
        normalizedOffset += size
      }
      offsets.push(text.length)
      const next = normalized.indexOf(needle, expected)
      const prev = normalized.lastIndexOf(needle, expected)
      const index = prev >= 0 && (next < 0 || expected - prev <= next - expected) ? prev : next
      if (index < 0) return null
      offset = offsets[index]!
      length = offsets[index + needle.length]! - offset
    }
  }
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let position = 0
  let started = false
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = position + (node.textContent?.length ?? 0)
    if (!started && next > offset) {
      range.setStart(node, offset - position)
      started = true
    }
    if (started && next >= offset + length) {
      range.setEnd(node, offset + length - position)
      return range
    }
    position = next
  }
  return null
}

function endpointLine(node: Node, offset: number, end: boolean) {
  const child =
    node.nodeType === Node.ELEMENT_NODE ? node.childNodes[Math.max(0, offset - Number(end))] : node
  const element = child instanceof Element ? child : child?.parentElement
  const marker = element?.closest<HTMLElement>('[data-source-line]')
  return Number((end && marker?.dataset.sourceEnd) || marker?.dataset.sourceLine)
}

export function selectionSourceLines(range: Range) {
  let start = endpointLine(range.startContainer, range.startOffset, false)
  let end = endpointLine(range.endContainer, range.endOffset, true)
  if (!start || !end) {
    // Dragging through a paragraph break can end on unmarked whitespace between blocks.
    const markers = range.cloneContents().querySelectorAll<HTMLElement>('[data-source-line]')
    const last = markers[markers.length - 1]
    start ||= Number(markers[0]?.dataset.sourceLine)
    end ||= Number(last?.dataset.sourceEnd ?? last?.dataset.sourceLine)
  }
  return { start, end }
}
