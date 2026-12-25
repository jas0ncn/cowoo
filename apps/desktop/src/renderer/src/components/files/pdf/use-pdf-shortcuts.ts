import { useEffect, type RefObject } from 'react'

export function usePdfShortcuts({
  containerRef,
  viewportRef,
  findOpen,
  onOpenFind,
  onCloseFind,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onPinchZoom
}: {
  readonly containerRef: RefObject<HTMLElement | null>
  readonly viewportRef: RefObject<HTMLElement | null>
  readonly findOpen: boolean
  onOpenFind(): void
  onCloseFind(): void
  onZoomIn(): void
  onZoomOut(): void
  onZoomReset(): void
  onPinchZoom(factor: number): void
}): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const container = containerRef.current
      if (!container) return
      const target = event.target instanceof Node ? event.target : null
      const focusedInside = Boolean(target && container.contains(target))
      const mod = event.metaKey || event.ctrlKey

      if (mod && !event.altKey && event.key.toLowerCase() === 'f') {
        if (!focusedInside) return
        event.preventDefault()
        onOpenFind()
        return
      }
      if (event.key === 'Escape' && findOpen && focusedInside) {
        event.preventDefault()
        event.stopPropagation()
        onCloseFind()
        return
      }
      if (!focusedInside || !mod || event.altKey) return
      if (event.key === '=' || event.key === '+') {
        event.preventDefault()
        onZoomIn()
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        onZoomOut()
      } else if (event.key === '0') {
        event.preventDefault()
        onZoomReset()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [containerRef, findOpen, onOpenFind, onCloseFind, onZoomIn, onZoomOut, onZoomReset])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const factor = event.deltaY < 0 ? 1.1 : 0.9
      onPinchZoom(factor)
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [viewportRef, onPinchZoom])
}
