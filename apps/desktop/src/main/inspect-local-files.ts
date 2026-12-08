import { access, constants, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'

export type LocalFileInspection =
  | {
      readonly path: string
      readonly kind: 'file'
      readonly size: number
      readonly parentDir: string
    }
  | { readonly path: string; readonly kind: 'directory' }
  | { readonly path: string; readonly kind: 'special' }
  | {
      readonly path: string
      readonly kind: 'unreadable'
      readonly reason: 'not_found' | 'permission'
    }

const MAX_BATCH = 50

async function inspectOne(path: string): Promise<LocalFileInspection> {
  try {
    const info = await stat(path)
    if (info.isDirectory()) return { path, kind: 'directory' }
    if (!info.isFile()) return { path, kind: 'special' }
    try {
      await access(path, constants.R_OK)
    } catch {
      return { path, kind: 'unreadable', reason: 'permission' }
    }
    return {
      path,
      kind: 'file',
      size: info.size,
      parentDir: basename(dirname(path))
    }
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : ''
    if (code === 'ENOENT') return { path, kind: 'unreadable', reason: 'not_found' }
    if (code === 'EACCES' || code === 'EPERM') {
      return { path, kind: 'unreadable', reason: 'permission' }
    }
    return { path, kind: 'unreadable', reason: 'permission' }
  }
}

export async function inspectLocalFiles(raw: unknown): Promise<LocalFileInspection[]> {
  if (!Array.isArray(raw)) return []
  const paths = raw
    .filter((item): item is string => typeof item === 'string' && isAbsolute(item))
    .slice(0, MAX_BATCH)
  return Promise.all(paths.map((path) => inspectOne(path)))
}
