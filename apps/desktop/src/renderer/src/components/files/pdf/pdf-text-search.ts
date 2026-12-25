import type { PDFDocumentProxy } from 'pdfjs-dist'

export interface PdfPageTextIndex {
  readonly pageNumber: number
  readonly text: string
}

export interface PdfTextMatch {
  readonly index: number
  readonly pageNumber: number
  readonly pageMatchOrdinal: number
}

export interface PdfSearchResult {
  readonly matches: readonly PdfTextMatch[]
  readonly truncated: boolean
  readonly hasExtractableText: boolean
}

export const MAX_PDF_SEARCH_MATCHES = 2000

export function buildPageTextIndex(
  pageNumber: number,
  rawItems: readonly string[]
): PdfPageTextIndex {
  return { pageNumber, text: rawItems.join('') }
}

export function searchPdfTextPages(
  pages: readonly PdfPageTextIndex[],
  query: string,
  caseSensitive: boolean,
  limit = MAX_PDF_SEARCH_MATCHES
): PdfSearchResult {
  const hasExtractableText = pages.some((page) => page.text.trim().length > 0)
  if (!query) {
    return { matches: [], truncated: false, hasExtractableText }
  }
  const needle = caseSensitive ? query : query.toLowerCase()
  const matches: PdfTextMatch[] = []
  let truncated = false

  for (const page of pages) {
    const haystack = caseSensitive ? page.text : page.text.toLowerCase()
    let fromIndex = 0
    let ordinal = 0
    while (fromIndex <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, fromIndex)
      if (found === -1) break
      if (matches.length >= limit) {
        truncated = true
        break
      }
      matches.push({
        index: matches.length,
        pageNumber: page.pageNumber,
        pageMatchOrdinal: ordinal
      })
      ordinal += 1
      fromIndex = found + Math.max(1, needle.length)
    }
    if (truncated) break
  }

  return { matches, truncated, hasExtractableText }
}

export async function extractPdfDocumentText(
  doc: PDFDocumentProxy,
  signal: AbortSignal
): Promise<readonly PdfPageTextIndex[]> {
  const pages: PdfPageTextIndex[] = []
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    if (signal.aborted) break
    const page = await doc.getPage(pageNumber)
    if (signal.aborted) break
    const content = await page.getTextContent()
    const items: string[] = []
    for (const item of content.items) {
      if ('str' in item) items.push(item.str)
    }
    pages.push(buildPageTextIndex(pageNumber, items))
  }
  return pages
}

export interface PdfHighlightRect {
  readonly key: string
  readonly matchIndex: number
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export function computeMatchHighlightRects(
  textLayerEl: HTMLElement,
  pageSheetEl: HTMLElement,
  query: string,
  caseSensitive: boolean,
  pageMatches: readonly PdfTextMatch[]
): PdfHighlightRect[] {
  if (!query || pageMatches.length === 0) return []
  const sheetRect = pageSheetEl.getBoundingClientRect()
  if (sheetRect.width === 0 || sheetRect.height === 0) return []

  const spans = Array.from(textLayerEl.querySelectorAll('span'))
  const textNodes: Array<{ readonly node: Text; readonly start: number; readonly end: number }> = []
  let fullText = ''
  for (const span of spans) {
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT)
    let current = walker.nextNode()
    while (current) {
      const text = current.textContent ?? ''
      if (text.length > 0) {
        const start = fullText.length
        fullText += text
        textNodes.push({ node: current as Text, start, end: fullText.length })
      }
      current = walker.nextNode()
    }
  }
  if (textNodes.length === 0) return []

  const haystack = caseSensitive ? fullText : fullText.toLowerCase()
  const needle = caseSensitive ? query : query.toLowerCase()
  const rects: PdfHighlightRect[] = []
  const range = document.createRange()

  let fromIndex = 0
  let ordinal = 0
  while (ordinal < pageMatches.length && fromIndex <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, fromIndex)
    if (found === -1) break
    const match = pageMatches[ordinal]!
    const endOffset = found + needle.length
    const startEntry = textNodes.find((n) => n.end > found)
    const endEntry = textNodes.find((n) => n.end >= endOffset) ?? textNodes.at(-1)
    if (startEntry && endEntry) {
      const startPos = Math.max(0, found - startEntry.start)
      const endPos = Math.min(
        endEntry.node.textContent?.length ?? 0,
        Math.max(0, endOffset - endEntry.start)
      )
      try {
        range.setStart(startEntry.node, startPos)
        range.setEnd(endEntry.node, endPos)
        const clientRects = range.getClientRects()
        for (let i = 0; i < clientRects.length; i += 1) {
          const box = clientRects[i]!
          if (box.width < 0.5 || box.height < 0.5) continue
          rects.push({
            key: `${match.index}-${i}`,
            matchIndex: match.index,
            left: box.left - sheetRect.left,
            top: box.top - sheetRect.top,
            width: box.width,
            height: box.height
          })
        }
      } catch {
        // Ignore range boundary errors if DOM structure changed mid-render.
      }
    }
    ordinal += 1
    fromIndex = found + Math.max(1, needle.length)
  }

  return rects
}
