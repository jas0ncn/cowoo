import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, opendir, realpath, stat } from 'node:fs/promises'
import { basename, normalize, parse } from 'node:path'
import {
  isAbsoluteLocalPath,
  isFolderAttachment,
  isIgnoredFolderNoiseName,
  MAX_FOLDER_ENTRY_COUNT,
  type MessageAttachment,
  type MessageFolderAttachment
} from '@cowoo/shared'
import { cleanSourceHint, stripControlChars } from './thread-attachment-classify.js'
import { SAFE_ATTACHMENT_ID } from './thread-attachments.js'

const PROMPT_SORT_CAP = 200
const PROMPT_SAMPLE_LIMIT = 20
const MAX_SAMPLE_ENTRY_CHARS = 120

export interface FolderEntrySample {
  readonly entryCount: number
  readonly entryCountTruncated: boolean
  readonly sampleEntries: readonly string[]
}

export type PromptFolderInspection =
  | {
      readonly ok: true
      readonly entryCount: number
      readonly entryCountTruncated: boolean
      readonly sampleEntries: readonly string[]
      readonly isSymlink: boolean
      readonly resolvedPath?: string
    }
  | {
      readonly ok: false
      readonly reason: 'not_found' | 'permission' | 'not_a_directory'
    }

function getErrorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code)
    : ''
}

export function normalizeLocalFolderPath(rawPath: string): string {
  const normalized = normalize(rawPath)
  const { root } = parse(normalized)
  if (normalized === root) return normalized
  let trimmed = normalized
  while (trimmed.length > root.length && (trimmed.endsWith('/') || trimmed.endsWith('\\'))) {
    trimmed = trimmed.slice(0, -1)
  }
  return trimmed || root
}

function formatEntryName(name: string, isDir: boolean): string {
  const cleaned = stripControlChars(name).trim().slice(0, MAX_SAMPLE_ENTRY_CHARS)
  const label = cleaned || name.slice(0, MAX_SAMPLE_ENTRY_CHARS)
  return isDir ? `${label}/` : label
}

export async function countFolderEntriesBounded(
  folderPath: string,
  options?: { readonly sampleLimit?: number }
): Promise<FolderEntrySample> {
  const sampleLimit = options?.sampleLimit ?? 0
  const dir = await opendir(folderPath)
  let entryCount = 0
  let entryCountTruncated = false
  const collected: Array<{ name: string; isDir: boolean }> = []
  let exceededSortCap = false

  try {
    while (true) {
      const dirent = await dir.read()
      if (!dirent) break
      if (isIgnoredFolderNoiseName(dirent.name)) continue

      entryCount += 1
      if (sampleLimit > 0) {
        if (!exceededSortCap && collected.length < PROMPT_SORT_CAP) {
          collected.push({ name: dirent.name, isDir: dirent.isDirectory() })
        } else {
          exceededSortCap = true
        }
      }

      if (entryCount > MAX_FOLDER_ENTRY_COUNT) {
        entryCount = MAX_FOLDER_ENTRY_COUNT
        entryCountTruncated = true
        break
      }
    }
  } finally {
    await dir.close()
  }

  let sampleEntries: string[] = []
  if (sampleLimit > 0 && collected.length > 0) {
    const ordered = exceededSortCap
      ? collected.slice(0, sampleLimit)
      : collected
          .toSorted((a, b) => {
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
            return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
          })
          .slice(0, sampleLimit)
    sampleEntries = ordered.map((item) => formatEntryName(item.name, item.isDir))
  }

  return { entryCount, entryCountTruncated, sampleEntries }
}

function readAccessMode(): number {
  return process.platform === 'win32' ? constants.R_OK : constants.R_OK | constants.X_OK
}

export async function inspectFolderForPrompt(folderPath: string): Promise<PromptFolderInspection> {
  if (!isAbsoluteLocalPath(folderPath)) {
    return { ok: false, reason: 'not_found' }
  }
  const normalized = normalizeLocalFolderPath(folderPath)
  try {
    const entryStat = await lstat(normalized)
    const targetStat = await stat(normalized)
    if (!targetStat.isDirectory()) {
      return { ok: false, reason: 'not_a_directory' }
    }
    await access(normalized, readAccessMode())
    const { entryCount, entryCountTruncated, sampleEntries } = await countFolderEntriesBounded(
      normalized,
      { sampleLimit: PROMPT_SAMPLE_LIMIT }
    )
    const isSymlink = entryStat.isSymbolicLink()
    let resolvedPath: string | undefined
    if (isSymlink) {
      const resolved = await realpath(normalized).catch(() => undefined)
      if (resolved && resolved !== normalized) {
        resolvedPath = resolved
      }
    }
    return {
      ok: true,
      entryCount,
      entryCountTruncated,
      sampleEntries,
      isSymlink,
      ...(resolvedPath ? { resolvedPath } : {})
    }
  } catch (error) {
    const code = getErrorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
      return { ok: false, reason: 'not_found' }
    }
    return { ok: false, reason: 'permission' }
  }
}

async function validateSingleFolderAttachment(
  attachment: MessageFolderAttachment
): Promise<MessageFolderAttachment> {
  if (!isAbsoluteLocalPath(attachment.path)) {
    throw new Error(`Folder "${attachment.name}" must use a valid absolute local path.`)
  }
  const normalized = normalizeLocalFolderPath(attachment.path)

  let isSymlink = false
  try {
    const entryStat = await lstat(normalized)
    isSymlink = entryStat.isSymbolicLink()
    const targetStat = await stat(normalized)
    if (!targetStat.isDirectory()) {
      throw new Error(`"${attachment.name}" is not a directory.`)
    }
    await access(normalized, readAccessMode())
  } catch (error) {
    if (error instanceof Error && error.message.endsWith('is not a directory.')) {
      throw error
    }
    const code = getErrorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
      throw new Error(`Folder "${attachment.name}" is no longer available on disk.`, {
        cause: error
      })
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw new Error(`Folder "${attachment.name}" is not readable on disk.`, { cause: error })
    }
    throw new Error(`Folder "${attachment.name}" is no longer available on disk.`, {
      cause: error
    })
  }

  let entryCount = 0
  let entryCountTruncated = false
  try {
    const counted = await countFolderEntriesBounded(normalized)
    entryCount = counted.entryCount
    entryCountTruncated = counted.entryCountTruncated
  } catch (error) {
    const code = getErrorCode(error)
    if (code === 'EACCES' || code === 'EPERM') {
      throw new Error(`Folder "${attachment.name}" is not readable on disk.`, { cause: error })
    }
    throw new Error(`Folder "${attachment.name}" is no longer available on disk.`, {
      cause: error
    })
  }

  let resolvedPath: string | undefined
  if (isSymlink) {
    const resolved = await realpath(normalized).catch(() => undefined)
    if (resolved && resolved !== normalized) {
      resolvedPath = resolved
    }
  }

  const rawName = basename(normalized) || normalized
  const safeName = stripControlChars(rawName).trim().slice(0, 255) || rawName.slice(0, 255)
  const sourceHint = cleanSourceHint(attachment.sourceHint)
  const safeId = SAFE_ATTACHMENT_ID.test(attachment.id) ? attachment.id : randomUUID()

  return {
    id: safeId,
    kind: 'folder',
    name: safeName,
    path: normalized,
    entryCount,
    entryCountTruncated,
    ...(sourceHint ? { sourceHint } : {}),
    ...(isSymlink ? { isSymlink: true } : {}),
    ...(resolvedPath ? { resolvedPath } : {})
  }
}

export async function validateAndNormalizeFolderAttachments(
  attachments: readonly MessageAttachment[] | undefined
): Promise<MessageAttachment[] | undefined> {
  if (!attachments || attachments.length === 0) {
    return attachments ? [...attachments] : undefined
  }
  if (!attachments.some(isFolderAttachment)) {
    return [...attachments]
  }
  const normalized: MessageAttachment[] = []
  for (const attachment of attachments) {
    if (!isFolderAttachment(attachment)) {
      normalized.push(attachment)
      continue
    }
    normalized.push(await validateSingleFolderAttachment(attachment))
  }
  return normalized
}
