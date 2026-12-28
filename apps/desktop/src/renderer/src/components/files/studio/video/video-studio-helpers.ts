import { displayWorkspacePath, type VideoRangeSelection } from '@cowoo/shared'
import type { PendingArtifactSelection } from '@/state/composer-artifact-refs'
import type { NormRect } from '../image/image-canvas-export'
import {
  captureAnnotatedVideoFrameBlob,
  captureCroppedVideoFrameBlob,
  captureVideoFrameBlob,
  formatVideoTimecode
} from './video-frame-capture'

export interface VideoStudioItem {
  readonly id: string
  readonly mode: 'point' | 'range' | 'region'
  readonly startSec: number
  readonly endSec?: number
  readonly frameTimeSec?: number
  readonly label: string
  readonly bboxNorm?: NormRect
  readonly bboxPx?: { x: number; y: number; w: number; h: number }
  readonly frameSize?: { width: number; height: number }
  readonly frameBlob?: Blob
  readonly thumbBlob?: Blob
  readonly thumbUrl?: string
}

export function makeVideoRangeLabel(startSec: number, endSec?: number): string {
  return endSec !== undefined
    ? `${formatVideoTimecode(startSec)}–${formatVideoTimecode(endSec)}`
    : formatVideoTimecode(startSec)
}

export function revokeVideoThumbs(items: readonly VideoStudioItem[]): void {
  for (const item of items) {
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
  }
}

export async function createVideoTimeItem(
  video: HTMLVideoElement | null,
  mode: 'point' | 'range',
  startSec: number,
  endSec?: number
): Promise<VideoStudioItem> {
  const frameBlob = video ? await captureVideoFrameBlob(video).catch(() => undefined) : undefined
  return {
    id: crypto.randomUUID(),
    mode,
    startSec,
    ...(endSec !== undefined ? { endSec } : {}),
    label: makeVideoRangeLabel(startSec, endSec),
    frameBlob,
    thumbBlob: frameBlob,
    thumbUrl: frameBlob ? URL.createObjectURL(frameBlob) : undefined
  }
}

export async function createVideoFrameRegionItem(
  video: HTMLVideoElement,
  bboxNorm: NormRect,
  existingItems: readonly VideoStudioItem[]
): Promise<VideoStudioItem> {
  const t = video.currentTime
  const enclosing = existingItems.find(
    (item) =>
      item.mode === 'range' &&
      item.endSec !== undefined &&
      t >= item.startSec - 0.05 &&
      t <= item.endSec + 0.05
  )
  const natW = video.videoWidth || video.clientWidth || 640
  const natH = video.videoHeight || video.clientHeight || 360
  const bboxPx = {
    x: Math.round(bboxNorm.x * natW),
    y: Math.round(bboxNorm.y * natH),
    w: Math.max(1, Math.round(bboxNorm.w * natW)),
    h: Math.max(1, Math.round(bboxNorm.h * natH))
  }
  const [annotatedBlob, cropBlob] = await Promise.all([
    captureAnnotatedVideoFrameBlob(video, bboxNorm).catch(() => undefined),
    captureCroppedVideoFrameBlob(video, bboxNorm).catch(() => undefined)
  ])
  const thumbSource = cropBlob ?? annotatedBlob
  const startSec = enclosing ? enclosing.startSec : t
  const endSec = enclosing ? enclosing.endSec : undefined
  return {
    id: crypto.randomUUID(),
    mode: 'region',
    startSec,
    endSec,
    frameTimeSec: t,
    label: makeVideoRangeLabel(startSec, endSec),
    bboxNorm,
    bboxPx,
    frameSize: { width: natW, height: natH },
    frameBlob: annotatedBlob,
    thumbBlob: thumbSource,
    thumbUrl: thumbSource ? URL.createObjectURL(thumbSource) : undefined
  }
}

export function mergeFocusedVideoSelection(
  prev: readonly VideoStudioItem[],
  sel: VideoRangeSelection
): { items: VideoStudioItem[]; focusedId: string } {
  const existing = prev.find(
    (item) =>
      item.mode === sel.mode &&
      Math.abs(item.startSec - sel.startSec) < 0.1 &&
      Math.abs((item.endSec ?? -1) - (sel.endSec ?? -1)) < 0.1
  )
  if (existing) return { items: [...prev], focusedId: existing.id }
  const id = crypto.randomUUID()
  return {
    focusedId: id,
    items: [
      ...prev,
      {
        id,
        mode: sel.mode,
        startSec: sel.startSec,
        endSec: sel.endSec,
        frameTimeSec: sel.frameTimeSec,
        label: makeVideoRangeLabel(sel.startSec, sel.endSec),
        bboxNorm: sel.bboxNorm,
        bboxPx: sel.bboxPx,
        frameSize: sel.frameSize
      }
    ]
  }
}

export async function hydrateVideoItemBlobs(
  video: HTMLVideoElement | null,
  item: VideoStudioItem
): Promise<VideoStudioItem> {
  if (item.frameBlob || !video || video.readyState < 2) return item
  if (item.mode === 'region' && item.bboxNorm) {
    const [annotatedBlob, cropBlob] = await Promise.all([
      captureAnnotatedVideoFrameBlob(video, item.bboxNorm).catch(() => undefined),
      captureCroppedVideoFrameBlob(video, item.bboxNorm).catch(() => undefined)
    ])
    const thumbSource = cropBlob ?? annotatedBlob
    if (!annotatedBlob && !thumbSource) return item
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
    return {
      ...item,
      frameBlob: annotatedBlob,
      thumbBlob: thumbSource,
      thumbUrl: thumbSource ? URL.createObjectURL(thumbSource) : undefined
    }
  }
  const frameBlob = await captureVideoFrameBlob(video).catch(() => undefined)
  if (!frameBlob) return item
  if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
  return {
    ...item,
    frameBlob,
    thumbBlob: frameBlob,
    thumbUrl: URL.createObjectURL(frameBlob)
  }
}

export function buildVideoSelections(params: {
  items: readonly VideoStudioItem[]
  path: string
  fileName: string
  duration: number
  forComposer: boolean
}): Omit<PendingArtifactSelection, 'previewUrl'>[] {
  const displayPath = displayWorkspacePath(params.path)
  return params.items.map((item) => {
    const ref: VideoRangeSelection = {
      id: crypto.randomUUID(),
      kind: 'video-range',
      artifactPath: params.path,
      displayPath,
      fileName: params.fileName,
      label: item.label,
      mode: item.mode,
      startSec: item.startSec,
      ...(item.endSec !== undefined ? { endSec: item.endSec } : {}),
      ...(params.duration > 0 ? { durationSec: params.duration } : {}),
      ...(item.frameTimeSec !== undefined ? { frameTimeSec: item.frameTimeSec } : {}),
      ...(item.bboxNorm ? { bboxNorm: item.bboxNorm } : {}),
      ...(item.bboxPx ? { bboxPx: item.bboxPx } : {}),
      ...(item.frameSize ? { frameSize: item.frameSize } : {})
    }
    return {
      ref,
      previewBlob: params.forComposer ? (item.thumbBlob ?? item.frameBlob) : item.frameBlob
    }
  })
}
