import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import type { PdfRotation } from '../file-tab-view-state'
import { findPageAtScrollOffset, PDF_PAGE_GAP_PX, type PdfPageLayoutMetric } from './pdf-layout'
import type { PdfTextMatch } from './pdf-text-search'
import { PdfPageView } from './PdfPageView'

const EMPTY_MATCHES: readonly PdfTextMatch[] = []
const RENDER_WINDOW_RADIUS = 2

export function PdfPageList({
  viewportRef,
  doc,
  metrics,
  scale,
  rotation,
  currentPage,
  scrollTarget,
  findQuery,
  findCaseSensitive,
  matches,
  activeMatchIndex,
  onScrollPosition,
  onNavigatePage
}: {
  readonly viewportRef: RefObject<HTMLDivElement | null>
  readonly doc: PDFDocumentProxy
  readonly metrics: readonly PdfPageLayoutMetric[]
  readonly scale: number
  readonly rotation: PdfRotation
  readonly currentPage: number
  readonly scrollTarget: {
    readonly page: number
    readonly offsetRatio?: number
    readonly nonce: number
    readonly behavior: ScrollBehavior
  } | null
  readonly findQuery: string
  readonly findCaseSensitive: boolean
  readonly matches: readonly PdfTextMatch[]
  readonly activeMatchIndex: number
  onScrollPosition(page: number, scrollOffsetRatio: number): void
  onNavigatePage(page: number): void
}) {
  const rafRef = useRef<number | null>(null)
  const metricsRef = useRef(metrics)
  metricsRef.current = metrics

  const matchesByPage = useMemo(() => {
    const map = new Map<number, PdfTextMatch[]>()
    for (const match of matches) {
      const bucket = map.get(match.pageNumber)
      if (bucket) bucket.push(match)
      else map.set(match.pageNumber, [match])
    }
    return map
  }, [matches])

  useEffect(() => {
    const el = viewportRef.current
    if (!el || !scrollTarget) return
    const targetMetric = metricsRef.current[scrollTarget.page - 1]
    if (!targetMetric) return
    const top = Math.max(
      0,
      targetMetric.top - 16 + (scrollTarget.offsetRatio ?? 0) * targetMetric.height
    )
    el.scrollTo({ top, behavior: scrollTarget.behavior })
  }, [scrollTarget, viewportRef])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  return (
    <div
      ref={viewportRef}
      tabIndex={0}
      data-slot="pdf-viewport"
      className="pdf-canvas-viewport min-h-0 flex-1 overflow-auto px-4 py-4 outline-none sm:px-6"
      onScroll={() => {
        if (rafRef.current !== null) return
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null
          const el = viewportRef.current
          if (!el) return
          const pos = findPageAtScrollOffset(metricsRef.current, el.scrollTop, el.clientHeight)
          onScrollPosition(pos.page, pos.scrollOffsetRatio)
        })
      }}
    >
      <div className="flex flex-col items-center" style={{ gap: `${PDF_PAGE_GAP_PX}px` }}>
        {metrics.map((metric) => {
          const shouldRender = Math.abs(metric.pageNumber - currentPage) <= RENDER_WINDOW_RADIUS
          return (
            <PdfPageView
              key={metric.pageNumber}
              doc={doc}
              pageNumber={metric.pageNumber}
              width={metric.width}
              height={metric.height}
              scale={scale}
              rotation={rotation}
              shouldRender={shouldRender}
              findQuery={findQuery}
              findCaseSensitive={findCaseSensitive}
              pageMatches={matchesByPage.get(metric.pageNumber) ?? EMPTY_MATCHES}
              activeMatchIndex={activeMatchIndex}
              onNavigatePage={onNavigatePage}
            />
          )
        })}
      </div>
    </div>
  )
}
