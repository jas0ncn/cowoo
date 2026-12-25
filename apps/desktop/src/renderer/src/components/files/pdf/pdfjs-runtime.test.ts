import type { PDFDocumentProxy } from 'pdfjs-dist'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./pdfjs-worker-entry?worker&inline', () => ({
  default: vi.fn()
}))

import { isPdfDocDestroyed, markPdfDocDestroyed } from './pdfjs-runtime'

describe('pdfjs-runtime lifecycle registry', () => {
  it('tracks destroyed PDFDocumentProxy instances synchronously for Activity reconnect guards', () => {
    const doc = { numPages: 3 } as unknown as PDFDocumentProxy
    expect(isPdfDocDestroyed(null)).toBe(true)
    expect(isPdfDocDestroyed(undefined)).toBe(true)
    expect(isPdfDocDestroyed(doc)).toBe(false)

    markPdfDocDestroyed(doc)
    expect(isPdfDocDestroyed(doc)).toBe(true)
  })
})
