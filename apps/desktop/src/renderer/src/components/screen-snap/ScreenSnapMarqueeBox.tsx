import { useRef, useState, type PointerEvent } from 'react'
import type { ScreenSnapPoint, ScreenSnapRect } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'

const handles = [
  ['nw', -1, -1],
  ['n', 0, -1],
  ['ne', 1, -1],
  ['e', 1, 0],
  ['se', 1, 1],
  ['s', 0, 1],
  ['sw', -1, 1],
  ['w', -1, 0]
] as const

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function adjustMarquee(
  rect: ScreenSnapRect,
  delta: ScreenSnapPoint,
  horizontal: number,
  vertical: number,
  area: { width: number; height: number }
): ScreenSnapRect {
  if (!horizontal && !vertical)
    return {
      ...rect,
      x: clamp(rect.x + delta.x, 0, area.width - rect.width),
      y: clamp(rect.y + delta.y, 0, area.height - rect.height)
    }
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height
  const x = horizontal === -1 ? clamp(rect.x + delta.x, 0, right - 8) : rect.x
  const y = vertical === -1 ? clamp(rect.y + delta.y, 0, bottom - 8) : rect.y
  return {
    x,
    y,
    width: horizontal === 1 ? clamp(right + delta.x, x + 8, area.width) - x : right - x,
    height: vertical === 1 ? clamp(bottom + delta.y, y + 8, area.height) - y : bottom - y
  }
}

export function ScreenSnapMarqueeBox({
  rect,
  editable,
  onEdit,
  onConfirm
}: {
  rect: ScreenSnapRect
  editable: boolean
  onEdit(rect: ScreenSnapRect): void
  onConfirm(): void
}) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<ScreenSnapRect | null>(null)
  const drag = useRef<{ point: ScreenSnapPoint; horizontal: number; vertical: number } | null>(null)
  const shown = preview ?? rect

  function start(event: PointerEvent<HTMLElement>, horizontal: number, vertical: number) {
    if (!editable || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { point: { x: event.clientX, y: event.clientY }, horizontal, vertical }
  }

  function next(event: PointerEvent<HTMLElement>) {
    const current = drag.current
    if (!current) return null
    return adjustMarquee(
      rect,
      { x: event.clientX - current.point.x, y: event.clientY - current.point.y },
      current.horizontal,
      current.vertical,
      { width: innerWidth, height: innerHeight }
    )
  }

  return (
    <div
      className={`absolute rounded-sm border-2 border-primary ${editable ? 'cursor-move bg-brand-soft' : 'pointer-events-none'}`}
      style={{ left: shown.x, top: shown.y, width: shown.width, height: shown.height }}
      onPointerDown={(event) => start(event, 0, 0)}
      onPointerMove={(event) => {
        const changed = next(event)
        if (changed) setPreview(changed)
      }}
      onPointerUp={(event) => {
        const changed = next(event)
        drag.current = null
        setPreview(null)
        if (
          changed &&
          Object.keys(changed).some(
            (key) => changed[key as keyof ScreenSnapRect] !== rect[key as keyof ScreenSnapRect]
          )
        )
          onEdit(changed)
      }}
      onPointerCancel={() => {
        drag.current = null
        setPreview(null)
      }}
      onDoubleClick={() => {
        if (editable) onConfirm()
      }}
    >
      {editable &&
        handles.map(([direction, x, y]) => (
          <button
            key={direction}
            type="button"
            aria-label={t('screenSnap.resizeSelection')}
            className="absolute size-3 rounded-sm border-2 border-primary bg-card"
            style={{
              left: `${(x + 1) * 50}%`,
              top: `${(y + 1) * 50}%`,
              transform: 'translate(-50%, -50%)',
              cursor: `${direction}-resize`
            }}
            onPointerDown={(event) => start(event, x, y)}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        ))}
    </div>
  )
}
