import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export type VideoCompareAudioSource = 'mute' | 'before' | 'after'

const SPEEDS = [0.5, 1, 1.5, 2] as const

export function formatCompareSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const mins = Math.floor(total / 60)
  const rem = total % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

export function VideoCompareControlBar({
  revNum,
  playing,
  rate,
  audio,
  currentTime,
  maxDuration,
  onTogglePlay,
  onSeek,
  onRateChange,
  onAudioChange
}: {
  readonly revNum: number
  readonly playing: boolean
  readonly rate: number
  readonly audio: VideoCompareAudioSource
  readonly currentTime: number
  readonly maxDuration: number
  onTogglePlay(): void
  onSeek(sec: number): void
  onRateChange(next: number): void
  onAudioChange(next: VideoCompareAudioSource): void
}) {
  const { t } = useTranslation()

  return (
    <div
      data-video-compare-controls
      className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-3 py-2 text-xs"
    >
      <Button type="button" size="xs" variant="secondary" onClick={onTogglePlay}>
        {playing ? t('studio.pause') : t('studio.play')}
      </Button>
      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
        {formatCompareSeconds(currentTime)} / {formatCompareSeconds(maxDuration)}
      </span>
      <input
        type="range"
        aria-label={t('studio.compare')}
        min={0}
        max={maxDuration || 1}
        step={0.05}
        value={Math.min(currentTime, maxDuration || 1)}
        onChange={(e) => onSeek(Number(e.currentTarget.value))}
        className="h-1.5 min-w-28 flex-1 cursor-pointer accent-primary"
      />
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="font-mono text-[11px] tabular-nums"
        onClick={() => {
          const next =
            SPEEDS[(SPEEDS.indexOf(rate as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!
          onRateChange(next)
        }}
      >
        {rate}x
      </Button>
      <div
        role="group"
        aria-label={t('studio.compareAudioSource')}
        className="inline-flex items-center rounded-md bg-muted/80 p-0.5 text-[11px]"
      >
        {(
          [
            { id: 'mute', label: t('studio.compareAudioMute') },
            { id: 'before', label: `v${revNum}` },
            { id: 'after', label: t('studio.currentVersion') }
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={audio === opt.id}
            data-video-audio={opt.id}
            onClick={() => onAudioChange(opt.id)}
            className={cn(
              'flex h-6 items-center rounded-[5px] px-2 font-medium whitespace-nowrap transition-colors',
              audio === opt.id
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  )
}
