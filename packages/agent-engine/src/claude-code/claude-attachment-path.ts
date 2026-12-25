import { isAbsolute, resolve, sep } from 'node:path'

function extractToolTargetPath(toolInput: unknown): string | null {
  if (!toolInput || typeof toolInput !== 'object') return null
  const record = toolInput as Record<string, unknown>
  for (const key of ['file_path', 'path', 'notebook_path'] as const) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

function isPathInsideDir(targetPath: string, dir: string): boolean {
  const resolvedTarget = resolve(targetPath)
  const resolvedDir = resolve(dir)
  return resolvedTarget === resolvedDir || resolvedTarget.startsWith(`${resolvedDir}${sep}`)
}

export function toolTargetsReadonlyAttachmentDir(
  toolInput: unknown,
  cwd: string,
  readonlyAttachmentDir: string
): boolean {
  const rawPath = extractToolTargetPath(toolInput)
  if (!rawPath) return false
  const absolute = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath)
  return isPathInsideDir(absolute, readonlyAttachmentDir)
}
