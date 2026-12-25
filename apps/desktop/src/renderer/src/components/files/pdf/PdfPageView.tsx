import type {
  PageViewport,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
  TextLayer
} from 'pdfjs-dist'
import { memo, useEffect, useRef, useState } from 'react'
import type { PdfRotation } from '../file-tab-view-state'
import {
  computeMatchHighlightRects,
  type PdfHighlightRect,
  type PdfTextMatch
} from './pdf-text-search'
import { PdfLinkLayer } from './PdfLinkLayer'
import { isPdfDocDestroyed, loadPdfJs } from './pdfjs-runtime'

const EMPTY_RECTS: readonly PdfHighlightRect[] = []

export const PdfPageView = memo(function PdfPageView({
  doc,
  pageNumber,
  width,
  height,
  scale,
  rotation,
  shouldRender,
  findQuery,
  findCaseSensitive,
  pageMatches,
  activeMatchIndex,
  onNavigatePage
}: {
  readonly doc: PDFDocumentProxy
  readonly pageNumber: number
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly rotation: PdfRotation
  readonly shouldRender: boolean
  readonly findQuery: string
  readonly findCaseSensitive: boolean
  readonly pageMatches: readonly PdfTextMatch[]
  readonly activeMatchIndex: number
  onNavigatePage(page: number): void
}) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const [renderedPage, setRenderedPage] = useState<PDFPageProxy | null>(null)
  const [renderedViewport, setRenderedViewport] = useState<PageViewport | null>(null)
  const [textLayerReady, setTextLayerReady] = useState(0)
  const [highlights, setHighlights] = useState<readonly PdfHighlightRect[]>(EMPTY_RECTS)

  useEffect(() => {
    const canvas = canvasRef.current
    const textLayerEl = textLayerRef.current
    if (!shouldRender || !canvas || !textLayerEl || isPdfDocDestroyed(doc)) {
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
      }
      if (textLayerEl) textLayerEl.replaceChildren()
      setRenderedPage(null)
      setRenderedViewport(null)
      setHighlights(EMPTY_RECTS)
      return
    }

    let cancelled = false
    let renderTask: RenderTask | null = null
    let textLayer: TextLayer | null = null

    void (async () => {
      try {
        const pdfjs = await loadPdfJs()
        const page = await doc.getPage(pageNumber)
        if (cancelled) return
        const totalRotation = (page.rotate + rotation) % 360
        const viewport = page.getViewport({ scale, rotation: totalRotation })
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const cssW = Math.max(1, Math.round(viewport.width))
        const cssH = Math.max(1, Math.round(viewport.height))
        canvas.width = Math.max(1, Math.round(cssW * dpr))
        canvas.height = Math.max(1, Math.round(cssH * dpr))
        canvas.style.width = `${cssW}px`
        canvas.style.height = `${cssH}px`

        renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          annotationMode: pdfjs.AnnotationMode.ENABLE
        })
        await renderTask.promise
        if (cancelled) return

        setRenderedPage(page)
        setRenderedViewport(viewport)

        textLayerEl.replaceChildren()
        textLayerEl.style.setProperty('--total-scale-factor', String(viewport.scale))
        pdfjs.setLayerDimensions(textLayerEl, viewport)
        const textContent = await page.getTextContent()
        if (cancelled) return
        textLayer = new pdfjs.TextLayer({
          textContentSource: textContent,
          container: textLayerEl,
          viewport
        })
        await textLayer.render()
        if (!cancelled) setTextLayerReady((n) => n + 1)
      } catch {
        // Ignore cancelled renders when scrolling or resizing rapidly.
      }
    })()

    return () => {
      cancelled = true
      renderTask?.cancel()
      textLayer?.cancel()
      canvas.width = 0
      canvas.height = 0
      textLayerEl.replaceChildren()
      setRenderedPage(null)
      setRenderedViewport(null)
    }
  }, [doc, pageNumber, scale, rotation, shouldRender])

  useEffect(() => {
    const textLayerEl = textLayerRef.current
    const sheetEl = sheetRef.current
    if (!shouldRender || !findQuery || pageMatches.length === 0 || !textLayerEl || !sheetEl) {
      setHighlights(EMPTY_RECTS)
      return
    }
    setHighlights(
      computeMatchHighlightRects(textLayerEl, sheetEl, findQuery, findCaseSensitive, pageMatches)
    )
  }, [shouldRender, findQuery, findCaseSensitive, pageMatches, textLayerReady, scale, rotation])

  useEffect(() => {
    if (activeMatchIndex < 0) return
    const sheetEl = sheetRef.current
    if (!sheetEl) return
    const activeEl = sheetEl.querySelector(`[data-match-index="${activeMatchIndex}"]`)
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
    }
  }, [activeMatchIndex, highlights])

  return (
    <div
      ref={sheetRef}
      data-pdf-page={pageNumber}
      className="pdf-page-sheet mx-auto shrink-0"
      style={{ width: `${width}px`, height: `${height}px` }}
    >
      <canvas ref={canvasRef} />
      {highlights.length > 0 && (
        <div className="pdf-highlight-layer">
          {highlights.map((rect) => (
            <span
              key={rect.key}
              data-match-index={rect.matchIndex}
              data-active={rect.matchIndex === activeMatchIndex ? 'true' : 'false'}
              className="pdf-highlight-rect"
              style={{
                left: `${rect.left}px`,
                top: `${rect.top}px`,
                width: `${rect.width}px`,
                height: `${rect.height}px`
              }}
            />
          ))}
        </div>
      )}
      <div ref={textLayerRef} className="pdf-text-layer select-text" />
      <PdfLinkLayer
        doc={doc}
        page={renderedPage}
        viewport={renderedViewport}
        onNavigatePage={onNavigatePage}
      />
    </div>
  )
})
