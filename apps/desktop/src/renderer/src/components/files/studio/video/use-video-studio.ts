import type { FileBrowserPreview } from '@cowoo/shared'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { PendingArtifactSelection } from '@/state/composer-artifact-refs'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import type { NormRect } from '../image/image-canvas-export'
import { dispatchStudioSelections } from '../studio-dispatch'
import {
  exportCurrentVideoFrame,
  hydrateMissingVideoBlobs,
  useVideoMediaTicket,
  useVideoSeekController,
  useVideoStudioHotkeys
} from './use-video-media'
import {
  buildVideoSelections,
  createVideoFrameRegionItem,
  createVideoTimeItem,
  makeVideoRangeLabel,
  mergeFocusedVideoSelection,
  revokeVideoThumbs,
  type VideoStudioItem
} from './video-studio-helpers'

export type { VideoStudioItem }

export function useVideoStudio({
  file,
  tab,
  reloadToken,
  saveFrameSeq,
  archived,
  videoRef
}: {
  file: Extract<FileBrowserPreview, { kind: 'video' }>
  tab: WorkspaceFileTab
  reloadToken: number
  saveFrameSeq: number
  archived: boolean
  videoRef: RefObject<HTMLVideoElement | null>
}) {
  const path = file.workspacePath ?? file.path
  const fileName = path.split('/').at(-1) ?? 'video.mp4'
  const { src, failed, setFailed } = useVideoMediaTicket(file, tab, path, reloadToken)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [items, setItems] = useState<VideoStudioItem[]>([])
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [askSelections, setAskSelections] = useState<
    Omit<PendingArtifactSelection, 'previewUrl'>[] | null
  >(null)
  const [savedFrame, setSavedFrame] = useState<{ fileName: string; path: string } | null>(null)
  const itemsRef = useRef<VideoStudioItem[]>(items)
  itemsRef.current = items

  useEffect(() => () => revokeVideoThumbs(itemsRef.current), [])

  const onHydrated = useCallback((id: string, hydrated: VideoStudioItem) => {
    setItems((prev) => prev.map((item) => (item.id === id ? hydrated : item)))
  }, [])
  const seek = useVideoSeekController(videoRef, itemsRef, setCurrentTime, onHydrated)

  useEffect(() => {
    const sel = tab.focusSelection
    if (sel?.kind !== 'video-range') return
    const targetSec = sel.frameTimeSec ?? sel.startSec
    seek.pendingSeekRef.current = targetSec
    setCurrentTime(targetSec)
    setItems((prev) => {
      const merged = mergeFocusedVideoSelection(prev, sel)
      setFocusedId(merged.focusedId)
      const matched = merged.items.find((item) => item.id === merged.focusedId)
      if (matched && !matched.frameBlob) seek.pendingHydrateIdRef.current = matched.id
      return merged.items
    })
    seek.applyPendingSeek()
  }, [
    seek.applyPendingSeek,
    seek.pendingHydrateIdRef,
    seek.pendingSeekRef,
    src,
    tab.focusSelection,
    tab.focusSelectionSeq
  ])

  const pinMoment = useCallback(
    async (explicitSec?: number) => {
      const sec = explicitSec ?? videoRef.current?.currentTime ?? currentTime
      const next = await createVideoTimeItem(videoRef.current, 'point', sec)
      setItems((prev) => [...prev, next])
      setFocusedId(next.id)
    },
    [currentTime, videoRef]
  )

  const addClip = useCallback(
    async (startSec: number, endSec: number) => {
      const next = await createVideoTimeItem(videoRef.current, 'range', startSec, endSec)
      setItems((prev) => [...prev, next])
      setFocusedId(next.id)
    },
    [videoRef]
  )

  const addFrameRegion = useCallback(
    async (bboxNorm: NormRect) => {
      if (!videoRef.current) return
      const next = await createVideoFrameRegionItem(videoRef.current, bboxNorm, itemsRef.current)
      setItems((prev) => [...prev, next])
      setFocusedId(next.id)
    },
    [videoRef]
  )

  useEffect(() => {
    if (saveFrameSeq <= 0) return
    void exportCurrentVideoFrame({
      video: videoRef.current,
      threadId: tab.threadId,
      archived,
      fileName,
      path
    }).then((exported) => {
      if (exported) setSavedFrame(exported)
    })
  }, [archived, fileName, path, saveFrameSeq, tab.threadId, videoRef])

  useVideoStudioHotkeys({
    archived,
    videoRef,
    currentTime,
    onPinMoment: () => void pinMoment(),
    onAddClip: (s, e) => void addClip(s, e)
  })

  function clearItems() {
    revokeVideoThumbs(itemsRef.current)
    setItems([])
    setFocusedId(null)
    setAskSelections(null)
  }

  return {
    path,
    fileName,
    src,
    failed,
    setFailed,
    currentTime,
    setCurrentTime,
    duration,
    setDuration,
    items,
    focusedId,
    askSelections,
    setAskSelections,
    savedFrame,
    setSavedFrame,
    seekTo: seek.seekTo,
    applyPendingSeek: seek.applyPendingSeek,
    hydratePendingItem: seek.hydratePendingItem,
    pinMoment,
    addClip,
    addFrameRegion,
    clearItems,
    updateClip(id: string, startSec: number, endSec: number) {
      setItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, startSec, endSec, label: makeVideoRangeLabel(startSec, endSec) }
            : item
        )
      )
    },
    removeItem(id: string) {
      setItems((prev) => {
        const target = prev.find((item) => item.id === id)
        if (target?.thumbUrl) URL.revokeObjectURL(target.thumbUrl)
        return prev.filter((item) => item.id !== id)
      })
      setFocusedId((curr) => (curr === id ? null : curr))
    },
    focusItem(id: string) {
      const target = itemsRef.current.find((item) => item.id === id)
      if (!target) return
      setFocusedId(id)
      if (!target.frameBlob) seek.pendingHydrateIdRef.current = id
      seek.seekTo(target.frameTimeSec ?? target.startSec, true)
    },
    async openAskCard() {
      if (itemsRef.current.length === 0) return
      const res = await hydrateMissingVideoBlobs(videoRef.current, itemsRef.current)
      if (res.changed) setItems(res.items)
      setAskSelections(
        buildVideoSelections({ items: res.items, path, fileName, duration, forComposer: false })
      )
    },
    async addAllToComposer() {
      if (itemsRef.current.length === 0) return
      const res = await hydrateMissingVideoBlobs(videoRef.current, itemsRef.current)
      if (res.changed) setItems(res.items)
      const dispatched = await dispatchStudioSelections({
        mode: 'composer',
        projectId: tab.projectId,
        threadId: tab.threadId,
        selections: buildVideoSelections({
          items: res.items,
          path,
          fileName,
          duration,
          forComposer: true
        }),
        instruction: ''
      })
      if (dispatched.ok) clearItems()
    }
  }
}
