import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { memo, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { PdfRotation } from '../file-tab-view-state'
import { isPdfDocDestroyed, loadPdfJs } from './pdfjs-runtime'

const THUMBNAIL_WIDTH_PX = 128

const PdfThumbnailItem = memo(function PdfThumbnailItem({
  doc,
  pageNumber,
  rotation,
  active,
  onSelect
}: {
  readonly doc: PDFDocumentProxy
  readonly pageNumber: number
  readonly rotation: PdfRotation
  readonly active: boolean
  onSelect(page: number): void
}) {
  const hostRef = useRef<HTMLButtonElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
      },
      { rootMargin: '160px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || isPdfDocDestroyed(doc)) return
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    let renderTask: RenderTask | null = null

    void (async () => {
      try {
        const pdfjs = await loadPdfJs()
        const page = await doc.getPage(pageNumber)
        if (cancelled) return
        const baseVp = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 })
        const scale = THUMBNAIL_WIDTH_PX / Math.max(1, baseVp.width)
        const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 })
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        renderTask = page.render({
          canvas,
          viewport,
          annotationMode: pdfjs.AnnotationMode.ENABLE
        })
        await renderTask.promise
      } catch {
        // Ignore cancelled thumbnail render tasks.
      }
    })()

    return () => {
      cancelled = true
      renderTask?.cancel()
      canvas.width = 0
      canvas.height = 0
    }
  }, [doc, pageNumber, rotation, visible])

  return (
    <button
      ref={hostRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      className="group flex w-full flex-col items-center gap-1 rounded-lg p-1.5 text-center transition hover:bg-accent/70"
    >
      <div
        className={cn(
          'flex min-h-20 w-[128px] items-center justify-center overflow-hidden rounded-xs border bg-white shadow-xs transition',
          active ? 'border-brand ring-2 ring-brand/40' : 'border-border'
        )}
      >
        <canvas ref={canvasRef} className="block max-w-full" />
      </div>
      <span
        className={cn(
          'text-[11px] tabular-nums',
          active ? 'font-medium text-brand-text' : 'text-muted-foreground'
        )}
      >
        {pageNumber}
      </span>
    </button>
  )
})

export function PdfThumbnailList({
  doc,
  numPages,
  currentPage,
  rotation,
  onSelectPage
}: {
  readonly doc: PDFDocumentProxy
  readonly numPages: number
  readonly currentPage: number
  readonly rotation: PdfRotation
  onSelectPage(page: number): void
}) {
  return (
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
      {Array.from({ length: numPages }, (_, idx) => {
        const pageNumber = idx + 1
        return (
          <PdfThumbnailItem
            key={pageNumber}
            doc={doc}
            pageNumber={pageNumber}
            rotation={rotation}
            active={pageNumber === currentPage}
            onSelect={onSelectPage}
          />
        )
      })}
    </div>
  )
}
