export interface NormRect {
  x: number
  y: number
  w: number
  h: number
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to encode PNG'))
    }, 'image/png')
  })
}

export async function renderCroppedImageBlob(
  img: HTMLImageElement,
  bboxNorm: NormRect
): Promise<Blob> {
  const natW = img.naturalWidth || img.width
  const natH = img.naturalHeight || img.height
  const sx = Math.max(0, Math.round(bboxNorm.x * natW))
  const sy = Math.max(0, Math.round(bboxNorm.y * natH))
  const sw = Math.max(1, Math.min(natW - sx, Math.round(bboxNorm.w * natW)))
  const sh = Math.max(1, Math.min(natH - sy, Math.round(bboxNorm.h * natH)))

  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  return await canvasToPng(canvas)
}

export async function renderMultiAnnotatedImageBlob(
  img: HTMLImageElement,
  regions: readonly { readonly index: number; readonly bboxNorm: NormRect }[]
): Promise<Blob> {
  const natW = img.naturalWidth || img.width
  const natH = img.naturalHeight || img.height
  const scale = Math.min(1, 1600 / Math.max(natW, natH, 1))
  const w = Math.max(1, Math.round(natW * scale))
  const h = Math.max(1, Math.round(natH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  ctx.drawImage(img, 0, 0, w, h)
  const lineW = Math.max(2, Math.round(Math.min(w, h) * 0.004))
  const badgeH = Math.max(18, Math.round(Math.min(w, h) * 0.032))
  const fontSize = Math.max(11, Math.round(badgeH * 0.65))

  for (const region of regions) {
    const rx = region.bboxNorm.x * w
    const ry = region.bboxNorm.y * h
    const rw = region.bboxNorm.w * w
    const rh = region.bboxNorm.h * h
    ctx.fillStyle = 'rgba(239, 68, 68, 0.14)'
    ctx.fillRect(rx, ry, rw, rh)
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = lineW
    ctx.strokeRect(rx, ry, rw, rh)

    const tag = `#${region.index}`
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`
    const padX = Math.round(badgeH * 0.35)
    const tagW = Math.ceil(ctx.measureText(tag).width) + padX * 2
    const tagY = Math.max(0, ry - badgeH)
    ctx.fillStyle = '#ef4444'
    ctx.fillRect(rx, tagY, tagW, badgeH)
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(tag, rx + padX, tagY + badgeH / 2)
  }

  return await canvasToPng(canvas)
}
