import type { PdfRotation, PdfZoomMode } from '../file-tab-view-state'

export const PDF_MIN_SCALE = 0.25
export const PDF_MAX_SCALE = 4
export const PDF_PAGE_GAP_PX = 12
export const PDF_HORIZONTAL_PADDING_PX = 36
export const PDF_VERTICAL_PADDING_PX = 32

export const PDF_ZOOM_STEPS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.85, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4
] as const
export const PDF_ZOOM_PRESETS = [0.5, 0.75, 1.25, 1.5, 2, 3] as const

export interface PdfPageBaseSize {
  readonly width: number
  readonly height: number
}

export interface PdfPageLayoutMetric {
  readonly pageNumber: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export function clampPdfScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(PDF_MAX_SCALE, Math.max(PDF_MIN_SCALE, scale))
}

export function clampPdfPage(page: number, totalPages: number): number {
  if (totalPages <= 0) return 1
  if (!Number.isFinite(page)) return 1
  return Math.min(totalPages, Math.max(1, Math.trunc(page)))
}

export function nextPdfRotation(rotation: PdfRotation): PdfRotation {
  return ((rotation + 90) % 360) as PdfRotation
}

export function rotatedPageSize(size: PdfPageBaseSize, rotation: PdfRotation): PdfPageBaseSize {
  return rotation % 180 === 0
    ? { width: size.width, height: size.height }
    : { width: size.height, height: size.width }
}

export function computePdfScale(
  mode: PdfZoomMode,
  container: { readonly width: number; readonly height: number },
  pageSize: PdfPageBaseSize,
  rotation: PdfRotation,
  customScale: number
): number {
  if (mode === 'custom') return clampPdfScale(customScale)
  const dims = rotatedPageSize(pageSize, rotation)
  if (dims.width <= 0 || dims.height <= 0) return 1
  const availableWidth = Math.max(120, container.width - PDF_HORIZONTAL_PADDING_PX)
  if (mode === 'fit-width') {
    return clampPdfScale(availableWidth / dims.width)
  }
  const availableHeight = Math.max(120, container.height - PDF_VERTICAL_PADDING_PX)
  return clampPdfScale(Math.min(availableWidth / dims.width, availableHeight / dims.height))
}

export function stepPdfZoom(currentScale: number, direction: 'in' | 'out'): number {
  const epsilon = 0.015
  if (direction === 'in') {
    const next = PDF_ZOOM_STEPS.find((step) => step > currentScale + epsilon)
    return next ?? PDF_MAX_SCALE
  }
  for (let i = PDF_ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
    if (PDF_ZOOM_STEPS[i]! < currentScale - epsilon) {
      return PDF_ZOOM_STEPS[i]!
    }
  }
  return PDF_MIN_SCALE
}

export function computePdfPageLayout(
  pageSizes: readonly PdfPageBaseSize[],
  scale: number,
  rotation: PdfRotation,
  gapPx = PDF_PAGE_GAP_PX,
  topPaddingPx = 16
): { readonly metrics: readonly PdfPageLayoutMetric[]; readonly totalHeight: number } {
  const metrics: PdfPageLayoutMetric[] = []
  let y = topPaddingPx
  for (let i = 0; i < pageSizes.length; i += 1) {
    const dims = rotatedPageSize(pageSizes[i]!, rotation)
    const width = Math.max(1, Math.round(dims.width * scale))
    const height = Math.max(1, Math.round(dims.height * scale))
    metrics.push({ pageNumber: i + 1, top: y, width, height })
    y += height + gapPx
  }
  return {
    metrics,
    totalHeight: Math.max(0, y - gapPx + topPaddingPx)
  }
}

export function findPageAtScrollOffset(
  metrics: readonly PdfPageLayoutMetric[],
  scrollTop: number,
  viewportHeight: number
): { readonly page: number; readonly scrollOffsetRatio: number } {
  if (metrics.length === 0) return { page: 1, scrollOffsetRatio: 0 }
  const anchor = scrollTop + Math.min(viewportHeight * 0.3, 180)
  let low = 0
  let high = metrics.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (metrics[mid]!.top <= anchor) low = mid
    else high = mid - 1
  }
  const active = metrics[low]!
  const offsetInPage = Math.max(0, scrollTop - active.top)
  const ratio = active.height > 0 ? Math.min(1, Math.max(0, offsetInPage / active.height)) : 0
  return { page: active.pageNumber, scrollOffsetRatio: ratio }
}
