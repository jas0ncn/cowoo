import { X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { NormRect } from './image-canvas-export'

export interface ImageCanvasBox {
  readonly id: string
  readonly index: number
  readonly bboxNorm: NormRect
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

export function ImageSelectionCanvas({
  enabled,
  regions,
  focusedId,
  onAddRect,
  onFocusRegion,
  onRemoveRegion
}: {
  enabled: boolean
  regions: readonly ImageCanvasBox[]
  focusedId?: string | null
  onAddRect(bboxNorm: NormRect): void
  onFocusRegion?(id: string): void
  onRemoveRegion?(id: string): void
}) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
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
    if (!enabled || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const pt = relativePoint(event.clientX, event.clientY)
    if (!pt) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraft({ x0: pt[0], y0: pt[1], x1: pt[0], y1: pt[1] })
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!enabled || !draft) return
    const pt = relativePoint(event.clientX, event.clientY)
    if (!pt) return
    setDraft((prev) => (prev ? { ...prev, x1: pt[0], y1: pt[1] } : null))
  }

  function handlePointerUp() {
    if (!draft) return
    const x = Math.min(draft.x0, draft.x1)
    const y = Math.min(draft.y0, draft.y1)
    const w = Math.abs(draft.x1 - draft.x0)
    const h = Math.abs(draft.y1 - draft.y0)
    setDraft(null)
    if (w >= 0.01 && h >= 0.01) {
      onAddRect({ x, y, w, h })
    }
  }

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
      data-image-selection-canvas={enabled ? 'rect' : 'idle'}
      className={cn(
        'absolute inset-0 z-10 h-full w-full touch-none select-none',
        enabled ? 'cursor-crosshair' : 'pointer-events-none'
      )}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {regions.map((region) => {
        const isFocused = focusedId === region.id
        return (
          <div
            key={region.id}
            data-image-region-box={region.index}
            data-focused={isFocused || undefined}
            style={{
              left: `${region.bboxNorm.x * 100}%`,
              top: `${region.bboxNorm.y * 100}%`,
              width: `${region.bboxNorm.w * 100}%`,
              height: `${region.bboxNorm.h * 100}%`
            }}
            className={cn(
              'group/box absolute border-2 transition-colors',
              isFocused
                ? 'border-brand bg-brand/20 ring-2 ring-brand/40'
                : 'border-brand bg-brand/12 hover:bg-brand/18'
            )}
            onPointerDown={(event) => {
              event.stopPropagation()
              onFocusRegion?.(region.id)
            }}
          >
            <span className="pointer-events-none absolute -top-4.5 left-[-2px] rounded-t bg-brand px-1 py-px font-mono text-[10px] leading-tight font-semibold text-primary-foreground shadow-xs">
              #{region.index}
            </span>
            {enabled && onRemoveRegion && (
              <button
                type="button"
                aria-label={t('common.remove', 'Remove')}
                className="absolute -top-2.5 -right-2.5 grid size-4 place-items-center rounded-full bg-popover text-muted-foreground opacity-0 shadow-xs ring-1 ring-border transition-opacity group-hover/box:opacity-100 hover:text-foreground focus-visible:opacity-100"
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
        )
      })}

      {draftBox && (
        <div
          style={{
            left: `${draftBox.x * 100}%`,
            top: `${draftBox.y * 100}%`,
            width: `${draftBox.w * 100}%`,
            height: `${draftBox.h * 100}%`
          }}
          className="pointer-events-none absolute border-2 border-dashed border-brand bg-brand/15"
        />
      )}
    </div>
  )
}
