import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENTS_BYTES
} from '@cowoo/shared'
import type { LocalFileInspection } from '@/types/desktop-bridge'
import type { ComposerNotice, PendingComposerAttachment } from '@/state/composer-attachments-store'
import {
  canAttachLocalFolders,
  inspectPaths,
  validateDroppedDirectory
} from './composer-folder-ingest'
export { inspectPaths }

const ALLOWED_IMAGE_SET = new Set<string>(ALLOWED_IMAGE_MIME_TYPES)

export interface DroppedFileCandidate {
  readonly file: File
  readonly localPath: string
  readonly isDirectoryEntry: boolean
}

export interface IngestSkip {
  readonly name: string
  readonly reasonKey: string
  readonly params?: Record<string, string | number>
}

export interface IngestResult {
  readonly accepted: PendingComposerAttachment[]
  readonly skips: IngestSkip[]
}

export type TranslateFn = (
  key: string,
  defaultValue: string,
  params?: Record<string, unknown>
) => string

function normalizeImageMime(type: string): string | null {
  const raw = type.trim().toLowerCase()
  const normalized = raw === 'image/jpg' ? 'image/jpeg' : raw
  return ALLOWED_IMAGE_SET.has(normalized) ? normalized : null
}

function isImageFile(file: File): boolean {
  return normalizeImageMime(file.type) != null
}

function dedupKeyFor(file: File, localPath: string): string {
  if (localPath) return `path:${localPath}`
  return `blob:${file.name}:${file.size}:${file.lastModified}`
}

export function extractDroppedFiles(dataTransfer: DataTransfer | null): DroppedFileCandidate[] {
  if (!dataTransfer) return []
  const getPath = window.cowooDesktop?.getFilePath?.bind(window.cowooDesktop)
  const fromItems: DroppedFileCandidate[] = []
  const items = Array.from(dataTransfer.items ?? [])
  for (const item of items) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (!file) continue
    const entry =
      'webkitGetAsEntry' in item ? (item as DataTransferItem).webkitGetAsEntry?.() : null
    fromItems.push({
      file,
      localPath: getPath?.(file) ?? '',
      isDirectoryEntry: Boolean(entry && entry.isDirectory)
    })
  }
  if (fromItems.length > 0) return fromItems
  return Array.from(dataTransfer.files ?? []).map((file) => ({
    file,
    localPath: getPath?.(file) ?? '',
    isDirectoryEntry: false
  }))
}

export function extractClipboardFiles(data: DataTransfer | null): DroppedFileCandidate[] {
  return data ? extractDroppedFiles(data) : []
}

function mb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024))
}

export function validateCandidates(params: {
  readonly current: readonly PendingComposerAttachment[]
  readonly incoming: readonly DroppedFileCandidate[]
  readonly inspections: ReadonlyMap<string, LocalFileInspection>
  readonly allowFolders?: boolean
  readonly platform?: string
}): IngestResult {
  const accepted: PendingComposerAttachment[] = []
  const skips: IngestSkip[] = []
  const existingKeys = new Set(params.current.map((item) => item.dedupKey))
  const allowFolders = params.allowFolders ?? canAttachLocalFolders()
  let imageCount = params.current.filter((item) => item.kind === 'image').length
  let totalBytes = params.current.reduce((sum, item) => sum + item.size, 0)
  const totalCount = params.current.length

  for (const candidate of params.incoming) {
    const name = candidate.file.name || 'file'
    const inspection = candidate.localPath ? params.inspections.get(candidate.localPath) : undefined
    const dirResult = validateDroppedDirectory({
      name,
      localPath: candidate.localPath,
      isDirectoryEntry: candidate.isDirectoryEntry,
      inspection,
      allowFolders,
      existingKeys,
      currentCount: totalCount,
      acceptedCount: accepted.length,
      platform: params.platform
    })
    if (dirResult.handled) {
      if (dirResult.accepted) accepted.push(dirResult.accepted)
      if (dirResult.skip) skips.push(dirResult.skip)
      continue
    }
    if (inspection?.kind === 'special' || inspection?.kind === 'unreadable') {
      skips.push({ name, reasonKey: 'attachments.errUnreadable', params: { name } })
      continue
    }
    const size = inspection?.kind === 'file' ? inspection.size : candidate.file.size
    if (size === 0) {
      skips.push({ name, reasonKey: 'attachments.errEmpty', params: { name } })
      continue
    }
    const image = isImageFile(candidate.file)
    const limit = image ? MAX_IMAGE_ATTACHMENT_BYTES : MAX_FILE_ATTACHMENT_BYTES
    if (size > limit) {
      skips.push({
        name,
        reasonKey: 'attachments.errTooLarge',
        params: { name, limitMb: mb(limit) }
      })
      continue
    }
    const key = dedupKeyFor(candidate.file, candidate.localPath)
    if (existingKeys.has(key)) {
      skips.push({ name, reasonKey: 'attachments.noticeDuplicate', params: { name } })
      continue
    }
    if (totalCount + accepted.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      skips.push({
        name,
        reasonKey: 'attachments.errMaxCount',
        params: { max: MAX_ATTACHMENTS_PER_MESSAGE }
      })
      continue
    }
    if (image && imageCount >= MAX_IMAGES_PER_MESSAGE) {
      skips.push({
        name,
        reasonKey: 'attachments.errMaxImages',
        params: { max: MAX_IMAGES_PER_MESSAGE }
      })
      continue
    }
    if (totalBytes + size > MAX_TOTAL_ATTACHMENTS_BYTES) {
      skips.push({
        name,
        reasonKey: 'attachments.errMaxTotalSize',
        params: { limitMb: mb(MAX_TOTAL_ATTACHMENTS_BYTES) }
      })
      continue
    }

    const mimeType = image
      ? (normalizeImageMime(candidate.file.type) ?? 'image/png')
      : candidate.file.type || 'application/octet-stream'
    const parentDir = inspection?.kind === 'file' ? inspection.parentDir : undefined
    existingKeys.add(key)
    accepted.push({
      localId: crypto.randomUUID(),
      kind: image ? 'image' : 'file',
      file: candidate.file,
      previewUrl: image ? URL.createObjectURL(candidate.file) : null,
      name,
      mimeType,
      size,
      dedupKey: key,
      localPath: candidate.localPath || undefined,
      parentDir
    })
    if (image) imageCount += 1
    totalBytes += size
  }

  return { accepted, skips }
}

const DUPLICATE_REASON_KEYS = new Set([
  'attachments.noticeDuplicate',
  'attachments.noticeDuplicateFolder'
])

export function buildIngestNotice(
  t: TranslateFn,
  acceptedCount: number,
  skips: readonly IngestSkip[]
): ComposerNotice | null {
  if (skips.length === 0) return null
  const details = skips.map((skip) => t(skip.reasonKey, skip.reasonKey, skip.params))
  if (acceptedCount === 0) {
    const allDupes = skips.every((s) => DUPLICATE_REASON_KEYS.has(s.reasonKey))
    if (allDupes) {
      return {
        level: 'info',
        summary: details[0] ?? t('attachments.noticeDuplicate', 'Skipped duplicate file')
      }
    }
    return {
      level: 'error',
      summary: details[0] ?? t('attachments.errUnreadable', 'Could not attach files.'),
      details: details.length > 1 ? details : undefined
    }
  }
  return {
    level: 'warning',
    summary: t(
      'attachments.noticePartialSummary',
      'Added {{added}} item(s); skipped {{skipped}}:',
      {
        count: acceptedCount,
        added: acceptedCount,
        skipped: skips.length
      }
    ),
    details
  }
}
