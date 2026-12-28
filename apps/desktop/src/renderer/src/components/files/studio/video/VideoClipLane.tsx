import { X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { formatVideoTimecode } from './video-frame-capture'

export interface VideoClipSpan {
  readonly id: string
  readonly startSec: number
  readonly endSec: number
}

type DragAction =
  | { kind: 'create'; anchorSec: number; currentSec: number }
  | { kind: 'left'; id: string; origStart: number; origEnd: number }
  | { kind: 'right'; id: string; origStart: number; origEnd: number }
  | {
      kind: 'move'
      id: string
      origStart: number
      origEnd: number
      anchorSec: number
      moved: boolean
    }

const MIN_CLIP_SEC = 0.2

export function VideoClipLane({
  duration,
  clips,
  focusedId,
  archived,
  onCreateClip,
  onUpdateClip,
  onFocusClip,
  onRemoveClip
}: {
  duration: number
  clips: readonly VideoClipSpan[]
  focusedId: string | null
  archived: boolean
  onCreateClip(startSec: number, endSec: number): void
  onUpdateClip(id: string, startSec: number, endSec: number): void
  onFocusClip(id: string): void
  onRemoveClip(id: string): void
}) {
  const { t } = useTranslation()
  const laneRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragAction | null>(null)
  const [draftCreate, setDraftCreate] = useState<{ start: number; end: number } | null>(null)
  const safeDuration = duration > 0 ? duration : 1

  function secFromClientX(clientX: number): number {
    const rect = laneRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return ratio * safeDuration
  }

  function handleLanePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (archived || event.button !== 0) return
    const sec = secFromClientX(event.clientX)
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { kind: 'create', anchorSec: sec, currentSec: sec }
    setDraftCreate({ start: sec, end: sec })
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const action = dragRef.current
    if (!action) return
    const sec = secFromClientX(event.clientX)
    if (action.kind === 'create') {
      action.currentSec = sec
      setDraftCreate({
        start: Math.min(action.anchorSec, sec),
        end: Math.max(action.anchorSec, sec)
      })
    } else if (action.kind === 'left') {
      const nextStart = Math.max(0, Math.min(action.origEnd - MIN_CLIP_SEC, sec))
      onUpdateClip(action.id, nextStart, action.origEnd)
    } else if (action.kind === 'right') {
      const nextEnd = Math.min(safeDuration, Math.max(action.origStart + MIN_CLIP_SEC, sec))
      onUpdateClip(action.id, action.origStart, nextEnd)
    } else if (action.kind === 'move') {
      const delta = sec - action.anchorSec
      if (Math.abs(delta) > 0.04) action.moved = true
      const span = action.origEnd - action.origStart
      const nextStart = Math.max(0, Math.min(safeDuration - span, action.origStart + delta))
      onUpdateClip(action.id, nextStart, nextStart + span)
    }
  }

  function handlePointerUp() {
    const action = dragRef.current
    dragRef.current = null
    setDraftCreate(null)
    if (!action) return
    if (action.kind === 'create') {
      const start = Math.min(action.anchorSec, action.currentSec)
      const end = Math.max(action.anchorSec, action.currentSec)
      if (end - start >= MIN_CLIP_SEC) onCreateClip(start, end)
    } else if (action.kind === 'move' && !action.moved) {
      onFocusClip(action.id)
    }
  }

  function startClipDrag(
    event: React.PointerEvent,
    clip: VideoClipSpan,
    kind: 'left' | 'right' | 'move'
  ) {
    event.stopPropagation()
    if (archived || event.button !== 0) return
    laneRef.current?.setPointerCapture(event.pointerId)
    dragRef.current =
      kind === 'move'
        ? {
            kind: 'move',
            id: clip.id,
            origStart: clip.startSec,
            origEnd: clip.endSec,
            anchorSec: secFromClientX(event.clientX),
            moved: false
          }
        : { kind, id: clip.id, origStart: clip.startSec, origEnd: clip.endSec }
  }

  return (
    <div
      ref={laneRef}
      data-video-clip-lane
      className={cn(
        'relative h-6 w-full rounded-md border border-border/60 bg-muted/40 select-none',
        !archived && 'cursor-crosshair'
      )}
      onPointerDown={handleLanePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {clips.map((clip) => {
        const leftPct = (clip.startSec / safeDuration) * 100
        const widthPct = Math.max(1.5, ((clip.endSec - clip.startSec) / safeDuration) * 100)
        const active = focusedId === clip.id
        return (
          <div
            key={clip.id}
            data-video-clip-bar={clip.id}
            data-focused={active || undefined}
            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
            className={cn(
              'group/clip absolute inset-y-0.5 flex items-center rounded border transition-colors',
              active
                ? 'border-brand bg-brand/30 text-foreground'
                : 'border-brand/50 bg-brand-soft text-brand-text hover:bg-brand/25',
              !archived && 'cursor-grab active:cursor-grabbing'
            )}
            onPointerDown={(event) => startClipDrag(event, clip, 'move')}
          >
            {!archived && (
              <span
                data-clip-resize="left"
                className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize rounded-l hover:bg-brand/60"
                onPointerDown={(event) => startClipDrag(event, clip, 'left')}
              />
            )}
            <span className="pointer-events-none mx-auto truncate px-2 font-mono text-[10px] tabular-nums">
              {formatVideoTimecode(clip.startSec)}–{formatVideoTimecode(clip.endSec)}
            </span>
            {!archived && (
              <>
                <span
                  data-clip-resize="right"
                  className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize rounded-r hover:bg-brand/60"
                  onPointerDown={(event) => startClipDrag(event, clip, 'right')}
                />
                <button
                  type="button"
                  aria-label={t('common.remove', 'Remove')}
                  className="absolute -top-2 -right-2 grid size-4 place-items-center rounded-full bg-popover text-muted-foreground opacity-0 shadow-xs ring-1 ring-border transition-opacity group-hover/clip:opacity-100 hover:text-foreground"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    onRemoveClip(clip.id)
                  }}
                >
                  <X className="size-2.5" />
                </button>
              </>
            )}
          </div>
        )
      })}

      {draftCreate && draftCreate.end - draftCreate.start >= 0.05 && (
        <div
          style={{
            left: `${(draftCreate.start / safeDuration) * 100}%`,
            width: `${((draftCreate.end - draftCreate.start) / safeDuration) * 100}%`
          }}
          className="pointer-events-none absolute inset-y-0.5 rounded border border-dashed border-brand bg-brand/20"
        />
      )}
    </div>
  )
}
