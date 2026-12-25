import { describe, expect, it } from 'vitest'
import { buildPageTextIndex, searchPdfTextPages } from './pdf-text-search'

describe('pdf-text-search', () => {
  it('finds multi-page matches with case sensitivity toggle', () => {
    const pages = [
      buildPageTextIndex(1, ['Cowoo ', 'PDF Preview']),
      buildPageTextIndex(2, ['Inline ', 'pdf ', 'viewer for cowoo'])
    ]

    const insensitive = searchPdfTextPages(pages, 'pdf', false)
    expect(insensitive.hasExtractableText).toBe(true)
    expect(insensitive.matches).toHaveLength(2)
    expect(insensitive.matches[0]?.pageNumber).toBe(1)
    expect(insensitive.matches[1]?.pageNumber).toBe(2)

    const sensitive = searchPdfTextPages(pages, 'PDF', true)
    expect(sensitive.matches).toHaveLength(1)
    expect(sensitive.matches[0]?.pageNumber).toBe(1)
  })

  it('detects scanned PDFs with no extractable text', () => {
    const pages = [buildPageTextIndex(1, ['   ']), buildPageTextIndex(2, [])]
    const result = searchPdfTextPages(pages, 'hello', false)
    expect(result.hasExtractableText).toBe(false)
    expect(result.matches).toHaveLength(0)
  })
})
