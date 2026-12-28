import { isThreadArchived, type FileBrowserPreview } from '@cowoo/shared'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileDefaultAppButton } from '../../FileDefaultAppButton'
import { FileUnavailable } from '../../WorkspaceImage'
import { StudioInlineAskCard } from '../StudioInlineAskCard'
import { VideoFrameSelectionCanvas } from './VideoFrameSelectionCanvas'
import { VideoSelectionTray } from './VideoSelectionTray'
import { VideoTimelineBar } from './VideoTimelineBar'
import { useVideoStudio } from './use-video-studio'

const SPEEDS = [0.5, 1, 1.5, 2] as const

export function VideoStudioViewer({
  file,
  tab,
  reloadToken,
  saveFrameSeq = 0,
  preferredAgentId
}: {
  file: Extract<FileBrowserPreview, { kind: 'video' }>
  tab: WorkspaceFileTab
  reloadToken: number
  saveFrameSeq?: number
  preferredAgentId?: string | null
}) {
  const { t } = useTranslation()
  const archived = useWorkspaceStore((s) =>
    tab.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [rate, setRate] = useState<number>(1)
  const studio = useVideoStudio({ file, tab, reloadToken, saveFrameSeq, archived, videoRef })

  const momentMarkers = useMemo(
    () =>
      studio.items
        .filter((item) => item.mode === 'point')
        .map((item) => ({ id: item.id, sec: item.startSec })),
    [studio.items]
  )
  const regionOverlays = useMemo(
    () =>
      studio.items
        .filter((item) => item.mode === 'region' && item.bboxNorm)
        .map((item) => ({
          id: item.id,
          atSec: item.frameTimeSec ?? item.startSec,
          bboxNorm: item.bboxNorm!
        })),
    [studio.items]
  )
  const clips = useMemo(
    () =>
      studio.items
        .filter((item) => item.mode === 'range' && item.endSec !== undefined)
        .map((item) => ({ id: item.id, startSec: item.startSec, endSec: item.endSec! })),
    [studio.items]
  )

  function togglePlay() {
    const v = videoRef.current
    if (!v) return
    if (v.paused) void v.play()
    else v.pause()
  }

  if (!file.playable || studio.failed) {
    return (
      <FileUnavailable name={studio.path} hint={t('artifacts.videoUnavailable')}>
        <FileDefaultAppButton file={file} workspace={tab} />
      </FileUnavailable>
    )
  }
  if (!studio.src) return <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-muted/20">
      {studio.savedFrame && (
        <div
          role="status"
          data-saved-frame-toast
          className="absolute top-3 right-3 z-20 flex items-center gap-2 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs shadow-sm"
        >
          <span>{t('studio.exportedImage', { file: studio.savedFrame.fileName })}</span>
          <Button
            size="xs"
            variant="link"
            className="h-auto p-0 text-xs"
            onClick={() => {
              useUiShellStore.getState().openTool({
                kind: 'file',
                projectId: tab.projectId,
                threadId: tab.threadId,
                path: studio.savedFrame!.path,
                workspacePath: studio.savedFrame!.path,
                displayName: studio.savedFrame!.fileName
              })
              studio.setSavedFrame(null)
            }}
          >
            {t('studio.openExported')}
          </Button>
        </div>
      )}

      <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden p-4">
        <div className="relative inline-block max-h-full max-w-full">
          <video
            ref={videoRef}
            aria-label={studio.fileName}
            className="block max-h-[60vh] max-w-full rounded-md bg-black shadow-xs"
            crossOrigin="anonymous"
            playsInline
            preload="metadata"
            muted={muted}
            src={studio.src}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => studio.setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              studio.setDuration(e.currentTarget.duration || 0)
              studio.applyPendingSeek()
            }}
            onLoadedData={() => void studio.hydratePendingItem()}
            onSeeked={() => void studio.hydratePendingItem()}
            onError={() => studio.setFailed(true)}
          />
          <VideoFrameSelectionCanvas
            enabled={!archived}
            currentTime={studio.currentTime}
            regions={regionOverlays}
            focusedId={studio.focusedId}
            onTogglePlay={togglePlay}
            onPauseForDraw={() => videoRef.current?.pause()}
            onDrawRegion={(bbox) => void studio.addFrameRegion(bbox)}
            onFocusRegion={studio.focusItem}
            onRemoveRegion={studio.removeItem}
          />
        </div>

        {studio.askSelections && !archived && (
          <div className="pointer-events-none absolute inset-x-4 bottom-3 z-30 flex justify-center">
            <StudioInlineAskCard
              projectId={tab.projectId}
              threadId={tab.threadId}
              selections={studio.askSelections}
              preferredAgentId={preferredAgentId}
              onClose={() => studio.setAskSelections(null)}
              onSent={() => studio.clearItems()}
            />
          </div>
        )}
      </div>

      <VideoTimelineBar
        playing={playing}
        muted={muted}
        rate={rate}
        currentTime={studio.currentTime}
        duration={studio.duration}
        momentMarkers={momentMarkers}
        regionMarkers={regionOverlays.map((r) => ({ id: r.id, sec: r.atSec }))}
        clips={clips}
        focusedId={studio.focusedId}
        archived={archived}
        onTogglePlay={togglePlay}
        onToggleMute={() => setMuted((m) => !m)}
        onCycleRate={() => {
          const next =
            SPEEDS[(SPEEDS.indexOf(rate as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!
          setRate(next)
          if (videoRef.current) videoRef.current.playbackRate = next
        }}
        onSeek={(sec) => studio.seekTo(sec)}
        onPinMoment={(sec) => void studio.pinMoment(sec)}
        onAddClipAtPlayhead={() => {
          const dur = studio.duration > 0 ? studio.duration : 10
          const start = studio.currentTime
          const end = Math.min(dur, start + Math.min(4, Math.max(1, dur * 0.2)))
          void studio.addClip(start, end)
        }}
        onCreateClip={(s, e) => void studio.addClip(s, e)}
        onUpdateClip={studio.updateClip}
        onFocusItem={studio.focusItem}
        onRemoveItem={studio.removeItem}
      />

      {!archived && (
        <VideoSelectionTray
          items={studio.items}
          focusedId={studio.focusedId}
          onSelect={studio.focusItem}
          onRemove={studio.removeItem}
          onClear={studio.clearItems}
          onAddToComposer={() => void studio.addAllToComposer()}
          onAsk={() => void studio.openAskCard()}
        />
      )}
    </div>
  )
}
