import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type {
  ArtifactSurface,
  ArtifactSurfaceChoice,
  ArtifactViewportState,
  FileTabViewState
} from '../file-tab-view-state'
import { ArtifactNoticeBar } from './ArtifactStatusCard'
import { ArtifactViewportToolbar } from './ArtifactViewportToolbar'
import { bindViewportWheel } from './artifact-viewport-wheel'
import type { GraphicSize } from './artifact-svg-export'

export function ArtifactViewport({
  size,
  defaultSurface,
  metaText,
  viewStateRef,
  children,
  onExportSvg,
  onExportPng
}: {
  size: GraphicSize
  defaultSurface: ArtifactSurfaceChoice
  metaText?: string
  viewStateRef: RefObject<FileTabViewState | null>
  children: ReactNode
  onExportSvg(): void
  onExportPng(surface: ArtifactSurface): Promise<void>
}) {
  const { t } = useTranslation()
  const { width, height } = size
  const stage = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<ArtifactViewportState | undefined>(
    () => viewStateRef.current?.viewport
  )
  const currentView = useRef(view)
  const atActual = useRef(view?.zoom === 1)
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [exportError, setExportError] = useState(false)
  const [exporting, setExporting] = useState(false)
  const busy = useRef(false)

  function update(next: ArtifactViewportState) {
    currentView.current = next
    const tab = viewStateRef.current
    if (tab) tab.viewport = next
    setView(next)
  }

  function center(mode: 'initial' | 'fit' | 'actual') {
    const node = stage.current
    if (!node || !node.clientWidth || !node.clientHeight) return
    const fit = Math.min((node.clientWidth - 48) / width, (node.clientHeight - 48) / height)
    const zoom = clampZoom(mode === 'actual' ? 1 : mode === 'initial' ? Math.min(1, fit) : fit)
    atActual.current = mode === 'actual' || (mode === 'initial' && zoom === 1)
    update({
      zoom,
      tx: (node.clientWidth - width * zoom) / 2,
      ty: (node.clientHeight - height * zoom) / 2,
      surface: currentView.current?.surface ?? defaultSurface
    })
  }

  function zoomBy(factor: number, x?: number, y?: number) {
    const state = currentView.current
    const node = stage.current
    if (!state || !node) return
    const zoom = clampZoom(state.zoom * factor)
    const anchorX = x ?? node.clientWidth / 2
    const anchorY = y ?? node.clientHeight / 2
    const ratio = zoom / state.zoom
    atActual.current = zoom === 1
    update({
      ...state,
      zoom,
      tx: anchorX - (anchorX - state.tx) * ratio,
      ty: anchorY - (anchorY - state.ty) * ratio
    })
  }

  function pan(dx: number, dy: number) {
    const state = currentView.current
    if (state) update({ ...state, tx: state.tx + dx, ty: state.ty + dy })
  }

  useLayoutEffect(() => {
    const node = stage.current
    if (!node) return
    const init = () => {
      if (!currentView.current) center('initial')
    }
    init()
    const observer = new ResizeObserver(init)
    observer.observe(node)
    const unbind = bindViewportWheel(node, zoomBy, pan)
    return () => {
      observer.disconnect()
      unbind()
    }
  }, [width, height, defaultSurface, viewStateRef])

  useEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => setDark(root.classList.contains('dark')))
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const choice = view?.surface ?? defaultSurface
  const surface = choice === 'auto' ? (dark ? 'dark' : 'light') : choice
  const toggleSize = () => center(atActual.current ? 'fit' : 'actual')
  const stopDrag = () => {
    pointer.current = null
    setDragging(false)
  }

  async function exportGraphic(format: 'svg' | 'png') {
    if (busy.current) return
    busy.current = true
    setExporting(true)
    setExportError(false)
    try {
      if (format === 'svg') onExportSvg()
      else await onExportPng(surface)
    } catch {
      setExportError(true)
    } finally {
      busy.current = false
      setExporting(false)
    }
  }

  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <ArtifactViewportToolbar
        zoom={view?.zoom ?? 1}
        surface={surface}
        metaText={metaText ?? `${Math.round(width)} × ${Math.round(height)}`}
        onZoom={zoomBy}
        onFit={() => center('fit')}
        onActual={() => center('actual')}
        onToggleSize={toggleSize}
        onSurfaceChange={(next) => {
          if (currentView.current) update({ ...currentView.current, surface: next })
        }}
        onExport={(format) => void exportGraphic(format)}
        exporting={exporting}
      />
      {exportError && (
        <ArtifactNoticeBar warning onDismiss={() => setExportError(false)}>
          {t('artifactPreview.exportError', 'Unable to export this graphic.')}
        </ArtifactNoticeBar>
      )}
      <div
        ref={stage}
        tabIndex={0}
        aria-label={t('artifactPreview.canvas', 'Graphic canvas')}
        className={cn(
          'relative min-h-0 flex-1 touch-none overflow-hidden outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
          `artifact-surface-${surface}`,
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
        onDoubleClick={toggleSize}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return
          switch (event.key) {
            case '+':
            case '=':
              zoomBy(1.25)
              break
            case '-':
              zoomBy(0.8)
              break
            case '0':
              center('fit')
              break
            case '1':
              center('actual')
              break
            default:
              return
          }
          event.preventDefault()
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
          setDragging(true)
        }}
        onPointerMove={(event) => {
          const last = pointer.current
          if (!last || last.id !== event.pointerId) return
          pan(event.clientX - last.x, event.clientY - last.y)
          pointer.current = { id: last.id, x: event.clientX, y: event.clientY }
        }}
        onLostPointerCapture={stopDrag}
      >
        {view && (
          <div
            className="pointer-events-none absolute left-0 top-0 origin-top-left select-none"
            style={{
              width,
              height,
              transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.zoom})`
            }}
          >
            {children}
          </div>
        )}
        <span className="pointer-events-none absolute bottom-2 right-2 hidden rounded bg-background/90 px-2 py-1 text-[11px] text-muted-foreground @min-[420px]:block">
          {t(
            'artifactPreview.gesture',
            'Drag to pan · Pinch or use a modifier with scroll to zoom'
          )}
        </span>
      </div>
    </div>
  )
}

function clampZoom(zoom: number) {
  return Math.min(8, Math.max(0.1, zoom))
}
