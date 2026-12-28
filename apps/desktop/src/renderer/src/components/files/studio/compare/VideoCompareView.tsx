import type { ArtifactRevisionSummary, FileBrowserPreview } from '@cowoo/shared'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { useVideoMediaTicket } from '../video/use-video-media'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { useRevisionBlobUrl, useRevisionRestore } from './use-revision-content'
import {
  formatCompareSeconds,
  VideoCompareControlBar,
  type VideoCompareAudioSource
} from './VideoCompareControlBar'

export function VideoCompareView({
  file,
  tab,
  reloadToken,
  artifactId,
  revision,
  archived,
  onClose,
  onRestored
}: {
  readonly file: Extract<FileBrowserPreview, { kind: 'video' }>
  readonly tab: WorkspaceFileTab
  readonly reloadToken: number
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const threadId = tab.threadId!
  const path = file.workspacePath ?? file.path
  const { src: afterUrl, failed: afterFailed } = useVideoMediaTicket(file, tab, path, reloadToken)
  const { url: beforeUrl, error: beforeError } = useRevisionBlobUrl(
    threadId,
    artifactId,
    revision.id
  )
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  const beforeRef = useRef<HTMLVideoElement>(null)
  const afterRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState<number>(1)
  const [audio, setAudio] = useState<VideoCompareAudioSource>('mute')
  const [currentTime, setCurrentTime] = useState(0)
  const [durations, setDurations] = useState<[number, number]>([0, 0])

  const maxDuration = Math.max(durations[0], durations[1], 0)
  const summary =
    durations[0] > 0 || durations[1] > 0
      ? `v${revision.revNum} ${formatCompareSeconds(durations[0])} / ${t('studio.currentVersion')} ${formatCompareSeconds(durations[1])}`
      : undefined

  useEffect(() => {
    const v1 = beforeRef.current
    const v2 = afterRef.current
    if (v1) {
      v1.playbackRate = rate
      v1.muted = audio !== 'before'
    }
    if (v2) {
      v2.playbackRate = rate
      v2.muted = audio !== 'after'
    }
  }, [rate, audio, beforeUrl, afterUrl])

  function seekBoth(targetSec: number) {
    const clamped = Math.max(0, Math.min(targetSec, maxDuration || targetSec))
    const v1 = beforeRef.current
    const v2 = afterRef.current
    if (v1 && v1.readyState >= 1) {
      v1.currentTime = durations[0] > 0 ? Math.min(clamped, durations[0]) : clamped
    }
    if (v2 && v2.readyState >= 1) {
      v2.currentTime = durations[1] > 0 ? Math.min(clamped, durations[1]) : clamped
    }
    setCurrentTime(clamped)
  }

  function togglePlay() {
    const v1 = beforeRef.current
    const v2 = afterRef.current
    if (!v1 || !v2) return
    if (playing) {
      v1.pause()
      v2.pause()
      setPlaying(false)
      return
    }
    const restart = maxDuration > 0 && currentTime >= maxDuration - 0.08
    if (restart) seekBoth(0)
    const startSec = restart ? 0 : currentTime
    if (durations[0] <= 0 || startSec < durations[0] - 0.05) void v1.play().catch(() => {})
    if (durations[1] <= 0 || startSec < durations[1] - 0.05) void v2.play().catch(() => {})
    setPlaying(true)
  }

  function handleTimeUpdate(sourceIndex: 0 | 1, sec: number) {
    const primaryIndex = durations[0] >= durations[1] ? 0 : 1
    if (sourceIndex === primaryIndex || !playing) setCurrentTime(sec)
  }

  function handleEnded() {
    const v1 = beforeRef.current
    const v2 = afterRef.current
    if ((!v1 || v1.paused || v1.ended) && (!v2 || v2.paused || v2.ended)) setPlaying(false)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-video-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        summary={summary}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {beforeError || afterFailed ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : !beforeUrl || !afterUrl ? (
        <div className="grid min-h-0 flex-1 place-items-center bg-muted/20">
          <p className="text-xs text-muted-foreground">{t('files.loading')}</p>
        </div>
      ) : (
        <>
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-auto bg-muted/20 p-4 md:grid-cols-2">
            {(
              [
                {
                  key: 'before',
                  label: `v${revision.revNum}`,
                  src: beforeUrl,
                  ref: beforeRef,
                  idx: 0 as const
                },
                {
                  key: 'after',
                  label: t('studio.currentVersion'),
                  src: afterUrl,
                  ref: afterRef,
                  idx: 1 as const
                }
              ] as const
            ).map((pane) => (
              <div
                key={pane.key}
                className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs"
              >
                <div className="flex h-7 shrink-0 items-center justify-between border-b border-border bg-muted/30 px-2.5 text-[11px] text-muted-foreground">
                  <span className="font-medium text-foreground">{pane.label}</span>
                  <span className="font-mono tabular-nums">
                    {formatCompareSeconds(durations[pane.idx])}
                  </span>
                </div>
                <div className="grid min-h-0 flex-1 place-items-center bg-black p-2">
                  <video
                    ref={pane.ref}
                    src={pane.src}
                    playsInline
                    preload="metadata"
                    muted={audio !== pane.key}
                    className="block max-h-[54vh] max-w-full object-contain"
                    onLoadedMetadata={(e) => {
                      const d = Number.isFinite(e.currentTarget.duration)
                        ? e.currentTarget.duration
                        : 0
                      setDurations((prev) => (pane.idx === 0 ? [d, prev[1]] : [prev[0], d]))
                    }}
                    onTimeUpdate={(e) => handleTimeUpdate(pane.idx, e.currentTarget.currentTime)}
                    onEnded={handleEnded}
                  />
                </div>
              </div>
            ))}
          </div>

          <VideoCompareControlBar
            revNum={revision.revNum}
            playing={playing}
            rate={rate}
            audio={audio}
            currentTime={currentTime}
            maxDuration={maxDuration}
            onTogglePlay={togglePlay}
            onSeek={seekBoth}
            onRateChange={setRate}
            onAudioChange={setAudio}
          />
        </>
      )}
    </div>
  )
}
