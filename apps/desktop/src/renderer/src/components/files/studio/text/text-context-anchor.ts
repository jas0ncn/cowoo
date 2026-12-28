import { displayWorkspacePath, type TextRangeSelection } from '@cowoo/shared'

export function extractTextContextAnchors(
  fullText: string,
  startLine: number,
  endLine: number
): { contextBefore?: string; contextAfter?: string } {
  const lines = fullText.split(/\r?\n/)
  const beforeLines = lines.slice(Math.max(0, startLine - 3), Math.max(0, startLine - 1))
  const afterLines = lines.slice(endLine, endLine + 2)
  const contextBefore = beforeLines.join('\n').trim().slice(0, 600)
  const contextAfter = afterLines.join('\n').trim().slice(0, 600)
  return {
    ...(contextBefore ? { contextBefore } : {}),
    ...(contextAfter ? { contextAfter } : {})
  }
}

export function buildTextRangeSelection(params: {
  path: string
  startLine: number
  endLine: number
  quote: string
  fullText: string
}): TextRangeSelection {
  const fileName = params.path.split(/[\\/]/).pop() ?? params.path
  const label =
    params.startLine === params.endLine
      ? `L${params.startLine}`
      : `L${params.startLine}–${params.endLine}`
  return {
    id: crypto.randomUUID(),
    kind: 'text-range',
    artifactPath: params.path,
    displayPath: displayWorkspacePath(params.path),
    fileName,
    label,
    startLine: params.startLine,
    endLine: params.endLine,
    quote: params.quote.slice(0, 4000),
    ...extractTextContextAnchors(params.fullText, params.startLine, params.endLine)
  }
}
