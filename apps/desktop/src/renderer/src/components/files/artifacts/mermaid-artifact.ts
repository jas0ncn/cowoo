import { sourceDiagnostic } from './artifact-diagnostic'
import { readSvgDimensions } from './svg-inspector'

export function mermaidDirective(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('%%'))
}

export function detectMermaidDiagramKind(source: string) {
  const lines = source.trimStart().split(/\r?\n/)
  const fence =
    lines[0]?.trim() === '---'
      ? lines.findIndex((line, index) => index > 0 && line.trim() === '---')
      : -1
  const word = mermaidDirective(fence < 0 ? source : lines.slice(fence + 1).join('\n'))
    ?.split(/\s+/)[0]
    ?.toLowerCase()
  switch (word) {
    case 'graph':
    case 'flowchart':
    case 'flowchart-elk':
      return 'flowchart'
    case 'sequencediagram':
      return 'sequence'
    case 'classdiagram':
    case 'classdiagram-v2':
      return 'classDiagram'
    case 'statediagram':
    case 'statediagram-v2':
      return 'stateDiagram'
    case 'erdiagram':
      return 'erDiagram'
    case 'gantt':
      return 'gantt'
    case 'pie':
      return 'pie'
    case 'mindmap':
      return 'mindmap'
    case 'timeline':
      return 'timeline'
    case 'gitgraph':
      return 'gitGraph'
    default:
      return 'diagram'
  }
}

export function extractMermaidError(error: unknown, source: string) {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : String(error)
  const match = /line\s+(\d+)/i.exec(message)
  const hash =
    typeof error === 'object' && error !== null && 'hash' in error
      ? (error.hash as { line?: number } | undefined)
      : undefined
  return sourceDiagnostic(
    source,
    message,
    match ? Number(match[1]) : typeof hash?.line === 'number' ? hash.line + 1 : undefined
  )
}

export function parseMermaidSvg(markup: string) {
  const template = document.createElement('template')
  template.innerHTML = markup
  const svg = template.content.firstElementChild
  if (!svg || svg.localName !== 'svg') throw new Error('Missing Mermaid SVG')
  return { svg, size: readSvgDimensions(svg) ?? { width: 640, height: 360 } }
}
