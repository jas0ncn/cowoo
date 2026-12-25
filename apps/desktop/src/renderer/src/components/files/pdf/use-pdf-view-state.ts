import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  getFileTabViewState,
  setFileTabViewState,
  type PdfRotation,
  type PdfSidebarMode,
  type PdfViewState,
  type PdfZoomMode
} from '../file-tab-view-state'
import {
  clampPdfPage,
  clampPdfScale,
  computePdfPageLayout,
  computePdfScale,
  nextPdfRotation,
  stepPdfZoom,
  type PdfPageBaseSize
} from './pdf-layout'
import type { PdfLoadStatus } from './pdf-document-source'

const DEFAULT_VIEW_STATE: PdfViewState = {
  page: 1,
  scrollOffsetRatio: 0,
  zoomMode: 'fit-width',
  scale: 1,
  rotation: 0,
  sidebarMode: 'none'
}

export function usePdfViewState({
  tabId,
  fileName,
  containerRef,
  status,
  numPages,
  pageSizes,
  hasOutline
}: {
  readonly tabId: string
  readonly fileName: string
  readonly containerRef: RefObject<HTMLDivElement | null>
  readonly status: PdfLoadStatus
  readonly numPages: number
  readonly pageSizes: readonly PdfPageBaseSize[]
  readonly hasOutline: boolean
}) {
  const restoredRef = useRef(false)
  const saved = getFileTabViewState(tabId)?.pdf ?? DEFAULT_VIEW_STATE

  const [page, setPage] = useState(saved.page)
  const [scrollOffsetRatio, setScrollOffsetRatio] = useState(saved.scrollOffsetRatio)
  const [zoomMode, setZoomMode] = useState<PdfZoomMode>(saved.zoomMode)
  const [customScale, setCustomScale] = useState(saved.scale)
  const [rotation, setRotation] = useState<PdfRotation>(saved.rotation)
  const [sidebarMode, setSidebarMode] = useState<PdfSidebarMode>(saved.sidebarMode)
  const [lastSidebarTab, setLastSidebarTab] = useState<'outline' | 'thumbnails'>(
    saved.sidebarMode === 'thumbnails' ? 'thumbnails' : 'outline'
  )
  const [containerSize, setContainerSize] = useState({ width: 720, height: 640 })
  const [scrollTarget, setScrollTarget] = useState<{
    readonly page: number
    readonly offsetRatio?: number
    readonly nonce: number
    readonly behavior: ScrollBehavior
  } | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => setContainerSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [containerRef])

  const narrowOverlay = containerSize.width < 520
  const compactZoom = containerSize.width < 480
  const effectiveWidth =
    sidebarMode !== 'none' && !narrowOverlay
      ? Math.max(180, containerSize.width - 188)
      : containerSize.width

  const scale = useMemo(() => {
    const refPage = pageSizes[page - 1] ?? pageSizes[0] ?? { width: 612, height: 792 }
    return computePdfScale(
      zoomMode,
      { width: effectiveWidth, height: Math.max(200, containerSize.height - 34) },
      refPage,
      rotation,
      customScale
    )
  }, [pageSizes, page, zoomMode, effectiveWidth, containerSize.height, rotation, customScale])

  const layout = useMemo(
    () => computePdfPageLayout(pageSizes, scale, rotation),
    [pageSizes, scale, rotation]
  )

  useEffect(() => {
    if (status !== 'ready') {
      restoredRef.current = false
      return
    }
    if (restoredRef.current || numPages === 0) return
    restoredRef.current = true
    const latest = getFileTabViewState(tabId)?.pdf ?? DEFAULT_VIEW_STATE
    const target = clampPdfPage(latest.page, numPages)
    setPage(target)
    if (target > 1 || latest.scrollOffsetRatio > 0) {
      setScrollTarget((cur) => ({
        page: target,
        offsetRatio: latest.scrollOffsetRatio,
        nonce: (cur?.nonce ?? 0) + 1,
        behavior: 'auto'
      }))
    }
  }, [status, numPages, tabId])

  useEffect(() => {
    const existing = getFileTabViewState(tabId)
    setFileTabViewState(tabId, {
      path: existing?.path ?? fileName,
      preview: existing?.preview ?? true,
      lineRequest: existing?.lineRequest,
      viewport: existing?.viewport,
      pdf: { page, scrollOffsetRatio, zoomMode, scale, rotation, sidebarMode }
    })
  }, [tabId, fileName, page, scrollOffsetRatio, zoomMode, scale, rotation, sidebarMode])

  const jumpToPage = useCallback(
    (nextPage: number, behavior: ScrollBehavior = 'smooth') => {
      if (numPages <= 0) return
      const clamped = clampPdfPage(nextPage, numPages)
      setPage(clamped)
      setScrollOffsetRatio(0)
      setScrollTarget((cur) => ({ page: clamped, nonce: (cur?.nonce ?? 0) + 1, behavior }))
    },
    [numPages]
  )

  const handleReloaded = useCallback((nextNumPages: number) => {
    setPage((prev) => {
      const clamped = clampPdfPage(prev, nextNumPages)
      setScrollTarget((cur) => ({ page: clamped, nonce: (cur?.nonce ?? 0) + 1, behavior: 'auto' }))
      return clamped
    })
  }, [])

  const zoomIn = useCallback(() => {
    setZoomMode('custom')
    setCustomScale(stepPdfZoom(scale, 'in'))
  }, [scale])

  const zoomOut = useCallback(() => {
    setZoomMode('custom')
    setCustomScale(stepPdfZoom(scale, 'out'))
  }, [scale])

  const pinchZoom = useCallback(
    (factor: number) => {
      setZoomMode('custom')
      setCustomScale(clampPdfScale(scale * factor))
    },
    [scale]
  )

  return {
    page,
    zoomMode,
    scale,
    rotation,
    sidebarMode,
    narrowOverlay,
    compactZoom,
    layout,
    scrollTarget,
    jumpToPage,
    handleReloaded,
    zoomIn,
    zoomOut,
    pinchZoom,
    selectZoomMode: (mode: 'fit-width' | 'fit-page') => setZoomMode(mode),
    selectScale: (nextScale: number) => {
      setZoomMode('custom')
      setCustomScale(clampPdfScale(nextScale))
    },
    rotateCw: () => setRotation((prev) => nextPdfRotation(prev)),
    toggleSidebar: () =>
      setSidebarMode((prev) =>
        prev === 'none' ? (hasOutline ? lastSidebarTab : 'thumbnails') : 'none'
      ),
    changeSidebarMode: (next: PdfSidebarMode) => {
      setSidebarMode(next)
      if (next !== 'none') setLastSidebarTab(next)
    },
    updateScrollPosition: (nextPage: number, ratio: number) => {
      setPage(nextPage)
      setScrollOffsetRatio(ratio)
    }
  }
}
