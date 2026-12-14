import type { ArtifactSurface } from '../file-tab-view-state'

export interface GraphicSize {
  width: number
  height: number
}

export const ARTIFACT_SURFACE_COLOR = { light: '#ffffff', dark: '#18181b' }
const SVG_NS = 'http://www.w3.org/2000/svg'
const MAX_CANVAS_SIDE = 8192

export function graphicBaseName(name: string) {
  return name.replace(/\.[^.]+$/, '') || name
}

export function downloadArtifact(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function svgBlob(markup: string) {
  return new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
}

export function serializeSizedSvg(svg: Element, { width, height }: GraphicSize) {
  svg.setAttribute('xmlns', SVG_NS)
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  if (svg instanceof SVGElement) {
    svg.style.removeProperty('max-width')
    svg.style.removeProperty('width')
    svg.style.removeProperty('height')
  }
  return new XMLSerializer().serializeToString(svg)
}

export function loadArtifactImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  return image.decode().then(() => image)
}

export async function exportImageAsPng2x(
  image: HTMLImageElement,
  { width, height }: GraphicSize,
  surface: ArtifactSurface,
  baseName: string
) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(2, MAX_CANVAS_SIDE / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  if (surface !== 'checker') {
    context.fillStyle = ARTIFACT_SURFACE_COLOR[surface]
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('PNG encoding failed'))),
      'image/png'
    )
  )
  downloadArtifact(blob, `${baseName}.png`)
}

export async function exportSvgAsPng2x({
  svgMarkup,
  size,
  surface,
  baseName,
  fallbackSvgProvider
}: {
  svgMarkup: string
  size: GraphicSize
  surface: ArtifactSurface
  baseName: string
  fallbackSvgProvider?: () => Promise<{ svgMarkup: string; size: GraphicSize }>
}) {
  async function render(markup: string, dimensions: GraphicSize) {
    const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
    const image = await loadArtifactImage(source)
    await exportImageAsPng2x(image, dimensions, surface, baseName)
  }
  try {
    await render(svgMarkup, size)
  } catch (error) {
    if (
      !(error instanceof DOMException) ||
      error.name !== 'SecurityError' ||
      !fallbackSvgProvider
    ) {
      throw error
    }
    const fallback = await fallbackSvgProvider()
    await render(fallback.svgMarkup, fallback.size)
  }
}
