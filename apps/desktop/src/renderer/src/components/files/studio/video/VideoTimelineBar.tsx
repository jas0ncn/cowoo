import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { VideoClipLane, type VideoClipSpan } from './VideoClipLane'
import { formatVideoTimecode } from './video-frame-capture'

const SPEEDS = [0.5, 1, 1.5, 2] as const

export function VideoTimelineBar({
  playing,
  muted,
  rate,
  currentTime,
  duration,
  momentMarkers,
  regionMarkers,
  clips,
  focusedId,
  archived,
  onTogglePlay,
  onToggleMute,
  onCycleRate,
  onSeek,
  onPinMoment,
  onAddClipAtPlayhead,
  onCreateClip,
  onUpdateClip,
  onFocusItem,
  onRemoveItem
}: {
  playing: boolean
  muted: boolean
  rate: number
  currentTime: number
  duration: number
  momentMarkers: readonly { readonly id: string; readonly sec: number }[]
  regionMarkers: readonly { readonly id: string; readonly sec: number }[]
  clips: readonly VideoClipSpan[]
  focusedId: string | null
  archived: boolean
  onTogglePlay(): void
  onToggleMute(): void
  onCycleRate(): void
  onSeek(sec: number): void
  onPinMoment(sec?: number): void
  onAddClipAtPlayhead(): void
  onCreateClip(startSec: number, endSec: number): void
  onUpdateClip(id: string, startSec: number, endSec: number): void
  onFocusItem(id: string): void
  onRemoveItem(id: string): void
}) {
  const { t } = useTranslation()
  const trackRef = useRef<HTMLDivElement>(null)
  const safeDuration = duration > 0 ? duration : 1
  const progressPct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100))

  function timeFromClientX(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return currentTime
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return ratio * safeDuration
  }

  return (
    <div className="shrink-0 space-y-1.5 border-t border-border bg-background/95 px-3 py-2">
      <div
        ref={trackRef}
        data-video-scrubber
        className="relative h-5 cursor-pointer py-2 select-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          onSeek(timeFromClientX(event.clientX))
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) onSeek(timeFromClientX(event.clientX))
        }}
        onDoubleClick={(event) => {
          if (!archived) onPinMoment(timeFromClientX(event.clientX))
        }}
      >
        <div className="relative h-1.5 w-full rounded-full bg-muted">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-foreground/30"
            style={{ width: `${progressPct}%` }}
          />
          {momentMarkers.map((marker) => (
            <span
              key={marker.id}
              data-video-moment-dot={marker.id}
              className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-text ring-2 ring-background"
              style={{ left: `${(marker.sec / safeDuration) * 100}%` }}
            />
          ))}
          {regionMarkers.map((marker) => (
            <span
              key={marker.id}
              data-video-region-dot={marker.id}
              className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-violet-500 ring-2 ring-background"
              style={{ left: `${(marker.sec / safeDuration) * 100}%` }}
            />
          ))}
          <span
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-foreground shadow-xs"
            style={{ left: `${progressPct}%` }}
          />
        </div>
      </div>

      <VideoClipLane
        duration={safeDuration}
        clips={clips}
        focusedId={focusedId}
        archived={archived}
        onCreateClip={onCreateClip}
        onUpdateClip={onUpdateClip}
        onFocusClip={onFocusItem}
        onRemoveClip={onRemoveItem}
      />

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t(playing ? 'studio.pause' : 'studio.play')}
          onClick={onTogglePlay}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
          {formatVideoTimecode(currentTime)} / {formatVideoTimecode(duration)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 px-1.5 font-mono text-[10px]"
          onClick={onCycleRate}
        >
          {SPEEDS.includes(rate as (typeof SPEEDS)[number]) ? `${rate}x` : '1x'}
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" onClick={onToggleMute}>
          {muted ? <VolumeX /> : <Volume2 />}
        </Button>

        {!archived && (
          <div className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-video-pin-btn
              onClick={() => onPinMoment()}
            >
              {t('studio.pinMoment')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-video-range-btn
              onClick={onAddClipAtPlayhead}
            >
              {t('studio.addClip')}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
