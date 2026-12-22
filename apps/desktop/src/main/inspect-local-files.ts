import { access, constants, lstat, opendir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, normalize, parse } from 'node:path'
import {
  isIgnoredFolderNoiseName,
  MAX_FOLDER_ENTRY_COUNT,
  type LocalFileInspection
} from '@cowoo/shared'

export type { LocalFileInspection }

const MAX_BATCH = 50

function normalizeLocalPath(rawPath: string): string {
  const normalized = normalize(rawPath)
  const { root } = parse(normalized)
  if (normalized === root) return normalized
  let trimmed = normalized
  while (trimmed.length > root.length && (trimmed.endsWith('/') || trimmed.endsWith('\\'))) {
    trimmed = trimmed.slice(0, -1)
  }
  return trimmed || root
}

async function countDirectoryEntries(
  dirPath: string
): Promise<{ readonly entryCount: number; readonly entryCountTruncated: boolean }> {
  const dir = await opendir(dirPath)
  let entryCount = 0
  let entryCountTruncated = false
  try {
    while (true) {
      const dirent = await dir.read()
      if (!dirent) break
      if (isIgnoredFolderNoiseName(dirent.name)) continue
      entryCount += 1
      if (entryCount > MAX_FOLDER_ENTRY_COUNT) {
        entryCount = MAX_FOLDER_ENTRY_COUNT
        entryCountTruncated = true
        break
      }
    }
  } finally {
    await dir.close()
  }
  return { entryCount, entryCountTruncated }
}

async function inspectOne(rawPath: string): Promise<LocalFileInspection> {
  if (!rawPath || rawPath.includes('\0') || !isAbsolute(rawPath)) {
    return { path: rawPath, kind: 'unreadable', reason: 'not_found' }
  }
  const normalized = normalizeLocalPath(rawPath)
  try {
    const entryStat = await lstat(normalized)
    const targetStat = await stat(normalized)
    const parent = dirname(normalized)
    const parentDir = parent === normalized ? '' : basename(parent)

    if (targetStat.isDirectory()) {
      const mode = process.platform === 'win32' ? constants.R_OK : constants.R_OK | constants.X_OK
      try {
        await access(normalized, mode)
      } catch {
        return { path: rawPath, kind: 'unreadable', reason: 'permission' }
      }
      const { entryCount, entryCountTruncated } = await countDirectoryEntries(normalized)
      const isSymlink = entryStat.isSymbolicLink()
      let resolvedPath: string | undefined
      if (isSymlink) {
        const resolved = await realpath(normalized).catch(() => undefined)
        if (resolved && resolved !== normalized) {
          resolvedPath = resolved
        }
      }
      return {
        path: rawPath,
        normalizedPath: normalized,
        kind: 'directory',
        name: basename(normalized) || normalized,
        parentDir,
        entryCount,
        entryCountTruncated,
        isSymlink,
        ...(resolvedPath ? { resolvedPath } : {})
      }
    }

    if (!targetStat.isFile()) return { path: rawPath, kind: 'special' }

    try {
      await access(normalized, constants.R_OK)
    } catch {
      return { path: rawPath, kind: 'unreadable', reason: 'permission' }
    }
    return {
      path: rawPath,
      kind: 'file',
      size: targetStat.size,
      parentDir
    }
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : ''
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
      return { path: rawPath, kind: 'unreadable', reason: 'not_found' }
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return { path: rawPath, kind: 'unreadable', reason: 'permission' }
    }
    return { path: rawPath, kind: 'unreadable', reason: 'permission' }
  }
}

export async function inspectLocalFiles(raw: unknown): Promise<LocalFileInspection[]> {
  if (!Array.isArray(raw)) return []
  const paths = raw
    .filter(
      (item): item is string => typeof item === 'string' && !item.includes('\0') && isAbsolute(item)
    )
    .slice(0, MAX_BATCH)
  return Promise.all(paths.map((path) => inspectOne(path)))
}
