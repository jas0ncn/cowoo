export interface ArtifactDiagnostic {
  message: string
  line?: number
  column?: number
  context?: { line: number; text: string }[]
}

export function sourceDiagnostic(
  source: string,
  message: string,
  line?: number,
  column?: number
): ArtifactDiagnostic {
  const lines = source.split(/\r\n?|\n/)
  const context = line
    ? lines.slice(Math.max(0, line - 2), line + 1).map((text, index) => ({
        line: Math.max(1, line - 1) + index,
        text: text.slice(0, 240)
      }))
    : undefined
  return { message, line, column, context }
}

export function sourcePosition(source: string, offset: number) {
  const lines = source.slice(0, offset).split(/\r\n?|\n/)
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 }
}
