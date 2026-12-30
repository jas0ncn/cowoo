import {
  isFolderAttachment,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FOLDER_ENTRY_COUNT,
  type LocalFileInspection,
  type MessageAttachment
} from '@cowoo/shared'
import type {
  PendingComposerAttachment,
  PendingComposerFolderAttachment
} from '@/state/composer-attachments-store'
import type { IngestResult, IngestSkip, TranslateFn } from './composer-attachment-ingest'

type DirectoryInspection = Extract<LocalFileInspection, { kind: 'directory' }>

export function canAttachLocalFolders(): boolean {
  return (
    typeof window !== 'undefined' &&
    !window.cowooDesktop?.isWebMode &&
    typeof window.cowooDesktop?.pickFolders === 'function'
  )
}

function stripTrailingSlash(path: string): string {
  if (path === '/' || /^[A-Za-z]:[\\/]?$/.test(path)) return path
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed || '/'
}

export function normalizeFolderPathForDedup(path: string, platform?: string): string {
  const resolvedPlatform =
    platform ?? (typeof window !== 'undefined' ? window.cowooDesktop?.platform : undefined)
  const trimmed = stripTrailingSlash(path)
  const caseInsensitive = resolvedPlatform === 'darwin' || resolvedPlatform === 'win32'
  const key = caseInsensitive ? trimmed.toLowerCase() : trimmed
  return `folder:${key}`
}

export function basenameFromPath(path: string): string {
  const trimmed = stripTrailingSlash(path)
  if (trimmed === '/' || /^[A-Za-z]:[\\/]?$/.test(trimmed)) return trimmed
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return idx >= 0 ? trimmed.slice(idx + 1) || trimmed : trimmed
}

export function validateFolderCandidate(params: {
  readonly inspection: DirectoryInspection
  readonly existingKeys: Set<string>
  readonly currentCount: number
  readonly acceptedCount: number
  readonly platform?: string
}): { readonly accepted?: PendingComposerFolderAttachment; readonly skip?: IngestSkip } {
  const { inspection, existingKeys, currentCount, acceptedCount, platform } = params
  const dedupKey = normalizeFolderPathForDedup(inspection.normalizedPath, platform)
  if (existingKeys.has(dedupKey)) {
    return {
      skip: {
        name: inspection.name,
        reasonKey: 'attachments.noticeDuplicateFolder',
        params: { name: inspection.name }
      }
    }
  }
  if (currentCount + acceptedCount >= MAX_ATTACHMENTS_PER_MESSAGE) {
    return {
      skip: {
        name: inspection.name,
        reasonKey: 'attachments.errMaxCount',
        params: { max: MAX_ATTACHMENTS_PER_MESSAGE }
      }
    }
  }
  existingKeys.add(dedupKey)
  return {
    accepted: {
      localId: crypto.randomUUID(),
      kind: 'folder',
      name: inspection.name,
      path: inspection.normalizedPath,
      size: 0,
      previewUrl: null,
      dedupKey,
      entryCount: inspection.entryCount,
      entryCountTruncated: inspection.entryCountTruncated,
      parentDir: inspection.parentDir || undefined,
      isSymlink: inspection.isSymlink || undefined,
      resolvedPath: inspection.resolvedPath
    }
  }
}

export function validateDroppedDirectory(params: {
  readonly name: string
  readonly localPath: string
  readonly isDirectoryEntry: boolean
  readonly inspection: LocalFileInspection | undefined
  readonly allowFolders: boolean
  readonly existingKeys: Set<string>
  readonly currentCount: number
  readonly acceptedCount: number
  readonly platform?: string
}): {
  readonly handled: boolean
  readonly accepted?: PendingComposerFolderAttachment
  readonly skip?: IngestSkip
} {
  const { inspection, isDirectoryEntry, allowFolders, name, localPath } = params
  if (inspection?.kind === 'directory') {
    if (!allowFolders) {
      return { handled: true, skip: { name, reasonKey: 'attachments.errFolderWebMode' } }
    }
    const outcome = validateFolderCandidate({
      inspection,
      existingKeys: params.existingKeys,
      currentCount: params.currentCount,
      acceptedCount: params.acceptedCount,
      platform: params.platform
    })
    return { handled: true, ...outcome }
  }
  if (!isDirectoryEntry) return { handled: false }
  if (!allowFolders || !localPath) {
    return { handled: true, skip: { name, reasonKey: 'attachments.errFolderWebMode' } }
  }
  return { handled: true, skip: { name, reasonKey: 'attachments.errUnreadable', params: { name } } }
}

export function validateFolderPaths(params: {
  readonly current: readonly PendingComposerAttachment[]
  readonly paths: readonly string[]
  readonly inspections: ReadonlyMap<string, LocalFileInspection>
  readonly platform?: string
}): IngestResult {
  const accepted: PendingComposerAttachment[] = []
  const skips: IngestSkip[] = []
  const existingKeys = new Set(params.current.map((item) => item.dedupKey))
  const currentCount = params.current.length

  for (const rawPath of params.paths) {
    const name = basenameFromPath(rawPath)
    const inspection = params.inspections.get(rawPath)
    if (!inspection || inspection.kind !== 'directory') {
      skips.push({ name, reasonKey: 'attachments.errUnreadable', params: { name } })
      continue
    }
    const result = validateFolderCandidate({
      inspection,
      existingKeys,
      currentCount,
      acceptedCount: accepted.length,
      platform: params.platform
    })
    if (result.accepted) accepted.push(result.accepted)
    if (result.skip) skips.push(result.skip)
  }

  return { accepted, skips }
}

export async function inspectPaths(
  paths: readonly string[]
): Promise<ReadonlyMap<string, LocalFileInspection>> {
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0 || !window.cowooDesktop?.inspectLocalFiles) return new Map()
  const results = await window.cowooDesktop.inspectLocalFiles(unique)
  return new Map(results.map((item) => [item.path, item]))
}

export function formatQueueMultiAttachmentLabel(
  attachments: readonly MessageAttachment[],
  hasContent: boolean,
  t: (key: string, opts: { count: number; defaultValue: string }) => string
): string | null {
  if (attachments.length <= 1) return null
  if (attachments.every(isFolderAttachment)) {
    return t('attachments.queueFolderCount', {
      count: attachments.length,
      defaultValue: '{{count}} folders'
    })
  }
  if (attachments.some(isFolderAttachment)) {
    return t('attachments.queueMixedCount', {
      count: attachments.length,
      defaultValue: '{{count}} attachments'
    })
  }
  if (!hasContent) return null
  return t('attachments.queueCount', {
    count: attachments.length,
    defaultValue: '{{count}} files'
  })
}

export function formatFolderCountLabel(
  t: TranslateFn,
  entryCount: number | undefined,
  entryCountTruncated: boolean | undefined
): string | null {
  if (entryCount === undefined) return null
  if (entryCount === 0) {
    return t('attachments.folderEmpty', 'Empty')
  }
  if (entryCountTruncated) {
    const formatted = (entryCount || MAX_FOLDER_ENTRY_COUNT).toLocaleString()
    return t('attachments.folderCountPlus', '{{count}}+ items', { count: formatted })
  }
  return t('attachments.folderCount', entryCount === 1 ? '{{count}} item' : '{{count}} items', {
    count: entryCount
  })
}
