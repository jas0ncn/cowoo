import { displayWorkspacePath, type ImageRegionSelection } from '@cowoo/shared'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { daemonResponse } from '@/lib/daemon-client'
import type { PendingArtifactSelection } from '@/state/composer-artifact-refs'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { dispatchStudioSelections } from '../studio-dispatch'
import {
  renderCroppedImageBlob,
  renderMultiAnnotatedImageBlob,
  type NormRect
} from './image-canvas-export'

export interface ImageRegionItem {
  readonly id: string
  readonly index: number
  readonly bboxNorm: NormRect
  readonly bboxPx: { x: number; y: number; w: number; h: number }
  readonly imageSize: { width: number; height: number }
  readonly cropBlob?: Blob
  readonly thumbUrl?: string
}

function reindexRegions(items: readonly ImageRegionItem[]): ImageRegionItem[] {
  return items.map((item, idx) => ({ ...item, index: idx + 1 }))
}

export function useImageStudio({
  tab,
  logicalPath,
  reloadToken,
  imgRef
}: {
  tab: WorkspaceFileTab
  logicalPath: string
  reloadToken: number
  imgRef: RefObject<HTMLImageElement | null>
}) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [imageUrl, setImageUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [regions, setRegions] = useState<ImageRegionItem[]>([])
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [askSelections, setAskSelections] = useState<
    Omit<PendingArtifactSelection, 'previewUrl'>[] | null
  >(null)
  const regionsRef = useRef<ImageRegionItem[]>(regions)
  regionsRef.current = regions

  const fileName = logicalPath.split(/[\\/]/).pop() ?? 'image.png'
  const displayPath = displayWorkspacePath(logicalPath)

  useEffect(() => {
    return () => {
      for (const item of regionsRef.current) {
        if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
      }
    }
  }, [])

  useEffect(() => {
    setFailed(false)
    if (!daemon) return
    const abort = new AbortController()
    let objectUrl: string | undefined
    const params = new URLSearchParams({ path: logicalPath })
    if (tab.threadId) params.set('threadId', tab.threadId)
    void daemonResponse(
      daemon,
      `/api/projects/${encodeURIComponent(tab.projectId)}/files/image?${params}`,
      { signal: abort.signal }
    )
      .then((res) => res.blob())
      .then((blob) => {
        if (abort.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setImageUrl(objectUrl)
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true)
      })
    return () => {
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [daemon, logicalPath, reloadToken, tab.projectId, tab.threadId])

  useEffect(() => {
    const sel = tab.focusSelection
    if (sel?.kind !== 'image-region') return
    setRegions((prev) => {
      const match = prev.find(
        (item) =>
          Math.abs(item.bboxNorm.x - sel.bboxNorm.x) < 0.005 &&
          Math.abs(item.bboxNorm.y - sel.bboxNorm.y) < 0.005 &&
          Math.abs(item.bboxNorm.w - sel.bboxNorm.w) < 0.005 &&
          Math.abs(item.bboxNorm.h - sel.bboxNorm.h) < 0.005
      )
      if (match) {
        setFocusedId(match.id)
        return prev
      }
      const id = crypto.randomUUID()
      setFocusedId(id)
      return reindexRegions([
        ...prev,
        {
          id,
          index: prev.length + 1,
          bboxNorm: sel.bboxNorm,
          bboxPx: sel.bboxPx,
          imageSize: sel.imageSize
        }
      ])
    })
  }, [tab.focusSelection, tab.focusSelectionSeq])

  async function addRect(bboxNorm: NormRect) {
    const img = imgRef.current
    if (!img || !img.naturalWidth) return
    const natW = img.naturalWidth
    const natH = img.naturalHeight
    const bboxPx = {
      x: Math.round(bboxNorm.x * natW),
      y: Math.round(bboxNorm.y * natH),
      w: Math.max(1, Math.round(bboxNorm.w * natW)),
      h: Math.max(1, Math.round(bboxNorm.h * natH))
    }
    const cropBlob = await renderCroppedImageBlob(img, bboxNorm).catch(() => undefined)
    const thumbUrl = cropBlob ? URL.createObjectURL(cropBlob) : undefined
    const id = crypto.randomUUID()
    setRegions((prev) =>
      reindexRegions([
        ...prev,
        {
          id,
          index: prev.length + 1,
          bboxNorm,
          bboxPx,
          imageSize: { width: natW, height: natH },
          cropBlob,
          thumbUrl
        }
      ])
    )
    setFocusedId(id)
  }

  function removeRegion(id: string) {
    setRegions((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target?.thumbUrl) URL.revokeObjectURL(target.thumbUrl)
      return reindexRegions(prev.filter((item) => item.id !== id))
    })
    setFocusedId((curr) => (curr === id ? null : curr))
  }

  function clearRegions() {
    for (const item of regionsRef.current) {
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
    }
    setRegions([])
    setFocusedId(null)
    setAskSelections(null)
  }

  const buildRef = (item: ImageRegionItem): ImageRegionSelection => ({
    id: crypto.randomUUID(),
    kind: 'image-region',
    artifactPath: logicalPath,
    displayPath,
    fileName,
    label: `#${item.index}`,
    shape: 'rect',
    regionIndex: item.index,
    bboxNorm: item.bboxNorm,
    bboxPx: item.bboxPx,
    imageSize: item.imageSize
  })

  async function addAllToComposer() {
    if (regions.length === 0) return
    const res = await dispatchStudioSelections({
      mode: 'composer',
      projectId: tab.projectId,
      threadId: tab.threadId,
      selections: regions.map((item) => ({ ref: buildRef(item), previewBlob: item.cropBlob })),
      instruction: ''
    })
    if (res.ok) clearRegions()
  }

  async function openAskCard() {
    if (regions.length === 0) return
    const compositeBlob = imgRef.current
      ? await renderMultiAnnotatedImageBlob(imgRef.current, regions).catch(() => undefined)
      : undefined
    setAskSelections(
      regions.map((item) => ({ ref: buildRef(item), previewBlob: compositeBlob ?? item.cropBlob }))
    )
  }

  return {
    fileName,
    imageUrl,
    failed,
    setFailed,
    regions,
    focusedId,
    setFocusedId,
    askSelections,
    setAskSelections,
    addRect,
    removeRegion,
    clearRegions,
    addAllToComposer,
    openAskCard
  }
}
