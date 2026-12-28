import type { NormRect } from '../image/image-canvas-export'

export function formatVideoTimecode(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0
  const mins = Math.floor(safe / 60)
  const rem = safe - mins * 60
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to capture video frame'))
    }, 'image/png')
  })
}

export async function captureVideoFrameBlob(video: HTMLVideoElement): Promise<Blob> {
  const width = video.videoWidth || video.clientWidth || 640
  const height = video.videoHeight || video.clientHeight || 360
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.drawImage(video, 0, 0, width, height)
  return await canvasToPng(canvas)
}

export async function captureAnnotatedVideoFrameBlob(
  video: HTMLVideoElement,
  bboxNorm: NormRect
): Promise<Blob> {
  const natW = video.videoWidth || video.clientWidth || 640
  const natH = video.videoHeight || video.clientHeight || 360
  const scale = Math.min(1, 1600 / Math.max(natW, natH, 1))
  const width = Math.max(1, Math.round(natW * scale))
  const height = Math.max(1, Math.round(natH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.drawImage(video, 0, 0, width, height)

  const rx = bboxNorm.x * width
  const ry = bboxNorm.y * height
  const rw = bboxNorm.w * width
  const rh = bboxNorm.h * height
  ctx.fillStyle = 'rgba(239, 68, 68, 0.14)'
  ctx.fillRect(rx, ry, rw, rh)
  ctx.strokeStyle = '#ef4444'
  ctx.lineWidth = Math.max(2, Math.round(Math.min(width, height) * 0.005))
  ctx.strokeRect(rx, ry, rw, rh)
  return await canvasToPng(canvas)
}

export async function captureCroppedVideoFrameBlob(
  video: HTMLVideoElement,
  bboxNorm: NormRect
): Promise<Blob> {
  const natW = video.videoWidth || video.clientWidth || 640
  const natH = video.videoHeight || video.clientHeight || 360
  const sx = Math.max(0, Math.round(bboxNorm.x * natW))
  const sy = Math.max(0, Math.round(bboxNorm.y * natH))
  const sw = Math.max(1, Math.min(natW - sx, Math.round(bboxNorm.w * natW)))
  const sh = Math.max(1, Math.min(natH - sy, Math.round(bboxNorm.h * natH)))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh)
  return await canvasToPng(canvas)
}
