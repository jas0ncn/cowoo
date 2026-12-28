import { X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { NormRect } from '../image/image-canvas-export'

export interface VideoFrameRegionOverlay {
  readonly id: string
  readonly atSec: number
  readonly bboxNorm: NormRect
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

export function VideoFrameSelectionCanvas({
  enabled,
  currentTime,
  regions,
  focusedId,
  onTogglePlay,
  onPauseForDraw,
  onDrawRegion,
  onFocusRegion,
  onRemoveRegion
}: {
  enabled: boolean
  currentTime: number
  regions: readonly VideoFrameRegionOverlay[]
  focusedId: string | null
  onTogglePlay(): void
  onPauseForDraw(): void
  onDrawRegion(bboxNorm: NormRect): void
  onFocusRegion(id: string): void
  onRemoveRegion(id: string): void
}) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
  const dragStateRef = useRef<{
    startClientX: number
    startClientY: number
    x0: number
    y0: number
    dragging: boolean
  } | null>(null)
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
    null
  )

  function relativePoint(clientX: number, clientY: number): [number, number] | null {
    const rect = hostRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return null
    return [
      clamp01((clientX - rect.left) / rect.width),
      clamp01((clientY - rect.top) / rect.height)
    ]
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const pt = relativePoint(event.clientX, event.clientY)
    if (!pt) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStateRef.current = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      x0: pt[0],
      y0: pt[1],
      dragging: false
    }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const state = dragStateRef.current
    if (!state || !enabled) return
    const dist = Math.hypot(event.clientX - state.startClientX, event.clientY - state.startClientY)
    if (!state.dragging && dist >= 4) {
      state.dragging = true
      onPauseForDraw()
    }
    if (!state.dragging) return
    const pt = relativePoint(event.clientX, event.clientY)
    if (pt) setDraft({ x0: state.x0, y0: state.y0, x1: pt[0], y1: pt[1] })
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const state = dragStateRef.current
    dragStateRef.current = null
    if (!state) return
    if (!state.dragging) {
      setDraft(null)
      onTogglePlay()
      return
    }
    const pt = relativePoint(event.clientX, event.clientY)
    const x1 = pt ? pt[0] : (draft?.x1 ?? state.x0)
    const y1 = pt ? pt[1] : (draft?.y1 ?? state.y0)
    setDraft(null)
    const x = Math.min(state.x0, x1)
    const y = Math.min(state.y0, y1)
    const w = Math.abs(x1 - state.x0)
    const h = Math.abs(y1 - state.y0)
    if (enabled && w >= 0.01 && h >= 0.01) {
      onDrawRegion({ x, y, w, h })
    }
  }

  const visibleRegions = regions.filter(
    (region) => region.id === focusedId || Math.abs(region.atSec - currentTime) < 0.25
  )
  const draftBox = draft
    ? {
        x: Math.min(draft.x0, draft.x1),
        y: Math.min(draft.y0, draft.y1),
        w: Math.abs(draft.x1 - draft.x0),
        h: Math.abs(draft.y1 - draft.y0)
      }
    : null

  return (
    <div
      ref={hostRef}
      data-video-frame-canvas={enabled ? 'active' : 'readonly'}
      className={cn(
        'absolute inset-0 z-10 h-full w-full touch-none select-none',
        enabled ? 'cursor-crosshair' : 'cursor-pointer'
      )}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        dragStateRef.current = null
        setDraft(null)
      }}
    >
      {visibleRegions.map((region) => (
        <div
          key={region.id}
          data-video-frame-region={region.id}
          data-focused={focusedId === region.id || undefined}
          style={{
            left: `${region.bboxNorm.x * 100}%`,
            top: `${region.bboxNorm.y * 100}%`,
            width: `${region.bboxNorm.w * 100}%`,
            height: `${region.bboxNorm.h * 100}%`
          }}
          className={cn(
            'group/vbox absolute border-2 transition-colors',
            focusedId === region.id
              ? 'border-violet-500 bg-violet-500/20 ring-2 ring-violet-400/50'
              : 'border-violet-500/90 bg-violet-500/12'
          )}
          onPointerDown={(event) => {
            event.stopPropagation()
            onFocusRegion(region.id)
          }}
        >
          {enabled && (
            <button
              type="button"
              aria-label={t('common.remove', 'Remove')}
              className="absolute -top-2.5 -right-2.5 grid size-4 place-items-center rounded-full bg-popover text-muted-foreground opacity-0 shadow-xs ring-1 ring-border transition-opacity group-hover/vbox:opacity-100 hover:text-foreground"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                onRemoveRegion(region.id)
              }}
            >
              <X className="size-2.5" />
            </button>
          )}
        </div>
      ))}

      {draftBox && (
        <div
          style={{
            left: `${draftBox.x * 100}%`,
            top: `${draftBox.y * 100}%`,
            width: `${draftBox.w * 100}%`,
            height: `${draftBox.h * 100}%`
          }}
          className="pointer-events-none absolute border-2 border-dashed border-violet-500 bg-violet-500/18"
        />
      )}
    </div>
  )
}
