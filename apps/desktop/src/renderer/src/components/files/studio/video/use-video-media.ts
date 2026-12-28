import { MediaTicketResponseSchema, type FileBrowserPreview } from '@cowoo/shared'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { exportWorkspaceImage } from '@/state/thread-artifacts-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { captureVideoFrameBlob, formatVideoTimecode } from './video-frame-capture'
import { hydrateVideoItemBlobs, type VideoStudioItem } from './video-studio-helpers'

export function useVideoSeekController(
  videoRef: RefObject<HTMLVideoElement | null>,
  itemsRef: RefObject<VideoStudioItem[]>,
  onCurrentTime: (sec: number) => void,
  onHydrated: (id: string, item: VideoStudioItem) => void
) {
  const pendingSeekRef = useRef<number | null>(null)
  const pendingHydrateIdRef = useRef<string | null>(null)

  const hydratePendingItem = useCallback(async () => {
    const id = pendingHydrateIdRef.current
    const video = videoRef.current
    if (!id || !video || video.readyState < 2) return
    const target = itemsRef.current.find((item) => item.id === id)
    if (!target || target.frameBlob) {
      pendingHydrateIdRef.current = null
      return
    }
    if (Math.abs(video.currentTime - (target.frameTimeSec ?? target.startSec)) > 0.35) return
    pendingHydrateIdRef.current = null
    const hydrated = await hydrateVideoItemBlobs(video, target)
    if (hydrated.frameBlob) onHydrated(id, hydrated)
  }, [itemsRef, onHydrated, videoRef])

  const seekTo = useCallback(
    (sec: number, pause = false) => {
      const video = videoRef.current
      const clamped =
        video && Number.isFinite(video.duration) && video.duration > 0
          ? Math.max(0, Math.min(sec, video.duration))
          : Math.max(0, sec)
      if (video && video.readyState >= 1) {
        if (pause) video.pause()
        const alreadyThere = Math.abs(video.currentTime - clamped) < 0.05
        video.currentTime = clamped
        if (alreadyThere && video.readyState >= 2) void hydratePendingItem()
      } else {
        pendingSeekRef.current = clamped
      }
      onCurrentTime(clamped)
    },
    [hydratePendingItem, onCurrentTime, videoRef]
  )

  const applyPendingSeek = useCallback(() => {
    const target = pendingSeekRef.current
    const video = videoRef.current
    if (target === null || !video || video.readyState < 1) return
    const clamped =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(target, video.duration)
        : target
    video.pause()
    const alreadyThere = Math.abs(video.currentTime - clamped) < 0.05
    video.currentTime = clamped
    onCurrentTime(clamped)
    pendingSeekRef.current = null
    if (alreadyThere && video.readyState >= 2) void hydratePendingItem()
  }, [hydratePendingItem, onCurrentTime, videoRef])

  return {
    pendingSeekRef,
    pendingHydrateIdRef,
    seekTo,
    applyPendingSeek,
    hydratePendingItem
  }
}

export async function exportCurrentVideoFrame(params: {
  video: HTMLVideoElement | null
  threadId: string | null
  archived: boolean
  fileName: string
  path: string
}): Promise<{ fileName: string; path: string } | null> {
  if (!params.video || !params.threadId || params.archived) return null
  const blob = await captureVideoFrameBlob(params.video)
  const stamp = formatVideoTimecode(params.video.currentTime)
    .replaceAll(':', '-')
    .replaceAll('.', '-')
  const exported = await exportWorkspaceImage(
    params.threadId,
    blob,
    `${params.fileName.replace(/\.[^.]+$/, '')}-frame-${stamp}.png`,
    params.path
  )
  return { fileName: exported.fileName, path: exported.logicalPath }
}

export async function hydrateMissingVideoBlobs(
  video: HTMLVideoElement | null,
  items: readonly VideoStudioItem[]
): Promise<{ items: VideoStudioItem[]; changed: boolean }> {
  if (!video || video.readyState < 2 || items.every((item) => Boolean(item.frameBlob))) {
    return { items: [...items], changed: false }
  }
  let changed = false
  const next = await Promise.all(
    items.map(async (item) => {
      if (item.frameBlob) return item
      const hydrated = await hydrateVideoItemBlobs(video, item)
      if (hydrated.frameBlob) changed = true
      return hydrated
    })
  )
  return { items: next, changed }
}

export function useVideoMediaTicket(
  file: Extract<FileBrowserPreview, { kind: 'video' }>,
  tab: WorkspaceFileTab,
  path: string,
  reloadToken: number
) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setSrc(undefined)
    setFailed(false)
    if (!file.playable || !daemon) return
    const abort = new AbortController()
    const params = new URLSearchParams({ path })
    if (tab.threadId) params.set('threadId', tab.threadId)
    void daemonFetch<unknown>(
      daemon,
      `/api/projects/${encodeURIComponent(tab.projectId)}/files/media-ticket?${params}`,
      { method: 'POST', signal: abort.signal }
    )
      .then((raw) => {
        const ticket = MediaTicketResponseSchema.parse(raw)
        if (!/^\/api\/media\/[a-f0-9]{64}$/.test(ticket.url)) throw new Error('Invalid media URL')
        if (!abort.signal.aborted) setSrc(`http://${daemon.host}:${daemon.port}${ticket.url}`)
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true)
      })
    return () => abort.abort()
  }, [daemon, file.playable, path, reloadToken, tab.projectId, tab.threadId])

  return { src, failed, setFailed }
}

export function useVideoStudioHotkeys({
  archived,
  videoRef,
  currentTime,
  onPinMoment,
  onAddClip
}: {
  archived: boolean
  videoRef: RefObject<HTMLVideoElement | null>
  currentTime: number
  onPinMoment(): void
  onAddClip(startSec: number, endSec: number): void
}) {
  useEffect(() => {
    let clipIn: number | null = null
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        archived ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      )
        return
      const key = event.key.toLowerCase()
      if (key === 'm') {
        event.preventDefault()
        onPinMoment()
      } else if (key === 'i') {
        event.preventDefault()
        clipIn = videoRef.current?.currentTime ?? currentTime
      } else if (key === 'o') {
        event.preventDefault()
        const outSec = videoRef.current?.currentTime ?? currentTime
        if (clipIn !== null && outSec > clipIn + 0.1) {
          onAddClip(clipIn, outSec)
          clipIn = null
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [archived, currentTime, onAddClip, onPinMoment, videoRef])
}
