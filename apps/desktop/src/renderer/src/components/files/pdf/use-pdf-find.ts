import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  extractPdfDocumentText,
  searchPdfTextPages,
  type PdfPageTextIndex
} from './pdf-text-search'
import { isPdfDocDestroyed } from './pdfjs-runtime'

export function usePdfFind({
  doc,
  docVersion,
  onJumpToPage
}: {
  readonly doc: PDFDocumentProxy | null
  readonly docVersion: number
  onJumpToPage(page: number): void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [active, setActive] = useState(0)
  const [pages, setPages] = useState<readonly PdfPageTextIndex[] | null>(null)

  useEffect(() => {
    setPages(null)
  }, [doc, docVersion])

  useEffect(() => {
    if (!open || !doc || isPdfDocDestroyed(doc) || pages !== null) return
    const controller = new AbortController()
    void (async () => {
      try {
        const indexed = await extractPdfDocumentText(doc, controller.signal)
        if (!controller.signal.aborted) setPages(indexed)
      } catch {
        if (!controller.signal.aborted) setPages([])
      }
    })()
    return () => controller.abort()
  }, [open, doc, pages])

  const result = useMemo(
    () => (pages ? searchPdfTextPages(pages, query, caseSensitive) : null),
    [pages, query, caseSensitive]
  )

  const matches = result?.matches ?? []
  const clampedActive = matches.length === 0 ? 0 : Math.min(active, matches.length - 1)
  const activeMatch = matches[clampedActive]

  useEffect(() => {
    if (!open || !query || !activeMatch) return
    onJumpToPage(activeMatch.pageNumber)
  }, [open, query, activeMatch, onJumpToPage])

  const step = useCallback(
    (forward: boolean) => {
      if (matches.length === 0) return
      setActive((prev) => {
        const base = Math.min(prev, matches.length - 1)
        return (base + (forward ? 1 : matches.length - 1)) % matches.length
      })
    },
    [matches.length]
  )

  const scannedNotice =
    open && query.length > 0 && result && !result.hasExtractableText
      ? t(
          'pdfPreview.scannedNoText',
          'This PDF appears to be a scanned image; text search is unavailable.'
        )
      : undefined

  return {
    open,
    query,
    caseSensitive,
    matches,
    active: clampedActive,
    activeMatchIndex: open && query && activeMatch ? activeMatch.index : -1,
    truncated: result?.truncated ?? false,
    scannedNotice,
    openFind: () => setOpen(true),
    closeFind: () => {
      setOpen(false)
      setQuery('')
      setActive(0)
    },
    toggleFind: () => {
      setOpen((prev) => {
        if (prev) {
          setQuery('')
          setActive(0)
        }
        return !prev
      })
    },
    changeQuery: (next: string) => {
      setQuery(next)
      setActive(0)
    },
    toggleCase: () => {
      setCaseSensitive((prev) => !prev)
      setActive(0)
    },
    step
  }
}
