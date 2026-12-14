import { sourceDiagnostic, type ArtifactDiagnostic } from './artifact-diagnostic'
import type { GraphicSize } from './artifact-svg-export'

type SvgInspection =
  | { status: 'empty' }
  | { status: 'error'; diagnostic: ArtifactDiagnostic }
  | { status: 'ready'; size?: GraphicSize; hasDisabledFeatures: boolean }

const unitScale: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  in: 96
}
const externalReference = /(?:https?:\/\/|javascript\s*:|(?:^|url\(\s*['"]?)\/\/)/i

function parseLength(value: string | null) {
  const match = value
    ?.trim()
    .match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|pt|pc|cm|mm|in)?$/i)
  if (!match) return undefined
  const size = Number(match[1]) * (unitScale[match[2]?.toLowerCase() ?? ''] ?? 1)
  return Number.isFinite(size) && size > 0 ? size : undefined
}

export function readSvgDimensions(svg: Element): GraphicSize | undefined {
  const width = parseLength(svg.getAttribute('width'))
  const height = parseLength(svg.getAttribute('height'))
  if (width && height) return { width, height }
  const box = svg
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  const boxWidth = box?.[2] ?? 0
  const boxHeight = box?.[3] ?? 0
  if (box?.length !== 4 || !box.every(Number.isFinite) || boxWidth <= 0 || boxHeight <= 0)
    return undefined
  const size = {
    width: width ?? (height ? height * (boxWidth / boxHeight) : boxWidth),
    height: height ?? (width ? width * (boxHeight / boxWidth) : boxHeight)
  }
  return Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width > 0 &&
    size.height > 0
    ? size
    : undefined
}

function hasDisabledSvgFeatures(svg: Element): boolean {
  for (const element of [svg, ...Array.from(svg.getElementsByTagName('*'))]) {
    const tag = element.localName.toLowerCase()
    if (tag === 'script' || tag === 'foreignobject') return true
    if (tag === 'style' && externalReference.test(element.textContent ?? '')) return true
    for (const attribute of Array.from(element.attributes)) {
      if (/^xmlns(?::|$)/i.test(attribute.name)) continue
      if (/^on[a-z]+$/i.test(attribute.localName) || externalReference.test(attribute.value))
        return true
    }
  }
  return false
}

export function inspectSvg(content: string, missingRootMessage: string): SvgInspection {
  if (!content.trim()) return { status: 'empty' }
  const parsed = new DOMParser().parseFromString(content, 'image/svg+xml')
  const svg = parsed.documentElement
  const error = Array.from(parsed.getElementsByTagName('parsererror')).find(
    (element) =>
      element.namespaceURI === 'http://www.w3.org/1999/xhtml' ||
      element.namespaceURI === 'http://www.mozilla.org/newlayout/xml/parsererror.xml'
  )
  if (error || svg.localName.toLowerCase() !== 'svg') {
    const message =
      error?.getElementsByTagName('div')[0]?.textContent?.trim() ||
      error?.textContent?.trim() ||
      missingRootMessage
    const location = message.match(/line\s+(\d+)(?:[^\n]*?column\s+(\d+))?/i)
    return {
      status: 'error',
      diagnostic: sourceDiagnostic(
        content,
        message,
        location ? Number(location[1]) : undefined,
        location?.[2] ? Number(location[2]) : undefined
      )
    }
  }
  return {
    status: 'ready',
    size: readSvgDimensions(svg),
    hasDisabledFeatures: hasDisabledSvgFeatures(svg)
  }
}
