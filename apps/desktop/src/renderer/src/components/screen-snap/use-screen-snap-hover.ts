import { useEffect, useRef, useState } from 'react'
import type {
  ScreenSnapBridge,
  ScreenSnapHover,
  ScreenSnapPoint,
  ScreenSnapRect
} from '@cowoo/shared'
import { preferredHoverDepth } from './screen-snap-hover-selection'

const MAX_REFINEMENTS = 18

export function useScreenSnapHover({
  api,
  enabled,
  bounds,
  initialPoint,
  dragging
}: {
  api?: ScreenSnapBridge
  enabled: boolean
  bounds: ScreenSnapRect | null | undefined
  initialPoint?: ScreenSnapPoint | null
  dragging: React.RefObject<ScreenSnapPoint | null>
}) {
  const [sample, setSample] = useState<{
    hover: ScreenSnapHover
    depth: number
    point: ScreenSnapPoint
  } | null>(null)
  const queued = useRef<ScreenSnapPoint | null>(null)
  const latest = useRef<ScreenSnapPoint | null>(null)
  const lifecycle = useRef({ version: 0, pending: false, last: 0 })
  const retries = useRef(0)
  const refresh = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const startX = initialPoint?.x
  const startY = initialPoint?.y
  useEffect(() => {
    const reset = () => {
      lifecycle.current = { version: lifecycle.current.version + 1, pending: false, last: 0 }
      clearTimeout(refresh.current)
      latest.current = null
      queued.current = null
      retries.current = 0
      setSample(null)
    }
    reset()
    if (enabled && bounds && startX !== undefined && startY !== undefined) {
      const point = { x: startX - bounds.x, y: startY - bounds.y }
      if (point.x >= 0 && point.y >= 0 && point.x < bounds.width && point.y < bounds.height)
        hit(point)
    }
    const off = api?.onDisplay(reset)
    const offClear = api?.onHoverClear(reset)
    return () => {
      off?.()
      offClear?.()
      reset()
    }
  }, [api, enabled, bounds?.x, bounds?.y, bounds?.width, bounds?.height, startX, startY])

  function step(delta: number) {
    setSample(
      (current) =>
        current && {
          ...current,
          depth: Math.max(0, Math.min(current.hover.candidates.length - 1, current.depth + delta))
        }
    )
  }

  useEffect(() => {
    if (enabled) return api?.onDepth(step)
  }, [api, enabled])

  function request(point: ScreenSnapPoint) {
    if (!api || !enabled || dragging.current) return
    const cycle = lifecycle.current
    if (cycle.pending) {
      queued.current = point
      return
    }
    clearTimeout(refresh.current)
    const delay = 24 - (performance.now() - cycle.last)
    if (delay > 0) {
      refresh.current = setTimeout(() => request(point), delay)
      return
    }
    cycle.pending = true
    cycle.last = performance.now()
    void api
      .hover(point)
      .then((hover) => {
        if (!hover || cycle !== lifecycle.current || dragging.current) return
        setSample((current) => ({
          hover,
          point,
          depth: preferredHoverDepth(current, hover, point)
        }))
        if (hover.refine && retries.current < MAX_REFINEMENTS) {
          retries.current += 1
          refresh.current = setTimeout(() => {
            if (latest.current) request(latest.current)
          }, 55)
        }
      })
      .catch(() => {})
      .finally(() => {
        cycle.pending = false
        if (cycle !== lifecycle.current || !queued.current) return
        const next = queued.current
        queued.current = null
        request(next)
      })
  }

  function hit(point: ScreenSnapPoint) {
    latest.current = point
    retries.current = 0
    request(point)
  }

  return { hover: sample?.hover, depth: sample?.depth ?? 0, step, hit }
}
