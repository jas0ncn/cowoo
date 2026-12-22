import {
  isPendingFolderAttachment,
  useComposerAttachmentsStore,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import {
  writeStoredDraftAttachments,
  type StoredDraftAttachment
} from '@/state/composer-draft-attachments'
import { buildIngestNotice, inspectPaths, type TranslateFn } from './composer-attachment-ingest'
import { validateFolderPaths } from './composer-folder-ingest'

export function toStoredDraftAttachments(
  items: readonly PendingComposerAttachment[]
): StoredDraftAttachment[] {
  return items.map((item) => {
    if (isPendingFolderAttachment(item)) {
      return {
        localId: item.localId,
        kind: 'folder',
        name: item.name,
        path: item.path,
        dedupKey: item.dedupKey,
        entryCount: item.entryCount,
        entryCountTruncated: item.entryCountTruncated,
        parentDir: item.parentDir,
        sourceHint: item.sourceHint,
        isSymlink: item.isSymlink,
        resolvedPath: item.resolvedPath
      }
    }
    return {
      localId: item.localId,
      name: item.name,
      mimeType: item.mimeType,
      size: item.size,
      file: item.file,
      kind: item.kind,
      dedupKey: item.dedupKey,
      sourceHint: item.sourceHint,
      localPath: item.localPath,
      parentDir: item.parentDir
    }
  })
}

export function fromStoredDraftAttachments(
  stored: readonly StoredDraftAttachment[]
): PendingComposerAttachment[] {
  return stored.map((item) => {
    if (item.kind === 'folder') {
      return {
        localId: item.localId,
        kind: 'folder',
        name: item.name,
        path: item.path,
        size: 0,
        previewUrl: null,
        dedupKey: item.dedupKey,
        entryCount: item.entryCount,
        entryCountTruncated: item.entryCountTruncated,
        parentDir: item.parentDir,
        sourceHint: item.sourceHint,
        isSymlink: item.isSymlink,
        resolvedPath: item.resolvedPath
      }
    }
    return {
      localId: item.localId,
      kind: item.kind === 'file' ? 'file' : 'image',
      file: item.file,
      previewUrl: item.kind === 'file' ? null : URL.createObjectURL(item.file),
      name: item.name,
      mimeType: item.mimeType,
      size: item.size,
      dedupKey: item.dedupKey ?? `blob:${item.name}:${item.size}:restored`,
      sourceHint: item.sourceHint,
      localPath: item.localPath,
      parentDir: item.parentDir
    }
  })
}

export async function revalidatePendingFolders(
  draftKey: string,
  translate: TranslateFn
): Promise<boolean> {
  if (!window.cowooDesktop?.inspectLocalFiles) return false
  const initial = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
  const folders = initial.filter(isPendingFolderAttachment)
  if (folders.length === 0) return false

  const inspections = await inspectPaths(folders.map((folder) => folder.path))
  const latest = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
  if (latest.length === 0) return false

  const inspectedIds = new Set(folders.map((folder) => folder.localId))
  let invalidCount = 0
  let changed = false

  const next = latest.map((item) => {
    if (!isPendingFolderAttachment(item) || !inspectedIds.has(item.localId)) return item
    const info = inspections.get(item.path)
    if (info?.kind === 'directory') {
      if (
        item.entryCount !== info.entryCount ||
        item.entryCountTruncated !== info.entryCountTruncated ||
        item.isSymlink !== (info.isSymlink || undefined) ||
        item.resolvedPath !== info.resolvedPath ||
        item.invalid
      ) {
        changed = true
      }
      return {
        ...item,
        entryCount: info.entryCount,
        entryCountTruncated: info.entryCountTruncated,
        parentDir: info.parentDir || item.parentDir,
        isSymlink: info.isSymlink || undefined,
        resolvedPath: info.resolvedPath,
        invalid: false
      }
    }
    invalidCount += 1
    if (!item.invalid) changed = true
    return { ...item, invalid: true }
  })

  if (changed) {
    useComposerAttachmentsStore.getState().setItems(draftKey, next)
    void writeStoredDraftAttachments(draftKey, toStoredDraftAttachments(next))
  }
  if (invalidCount > 0) {
    useComposerAttachmentsStore.getState().setNotice(draftKey, {
      level: 'warning',
      summary: translate(
        'attachments.noticeInvalidDraftFolders',
        'Some attached folders are no longer available. Remove them before sending.'
      )
    })
  }
  return invalidCount > 0
}

export async function appendComposerFolderPaths(
  draftKey: string,
  paths: readonly string[],
  translate: TranslateFn,
  markDirty: (key: string) => void
): Promise<void> {
  if (paths.length === 0) return
  const current = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
  const inspections = await inspectPaths(paths)
  const { accepted, skips } = validateFolderPaths({ current, paths, inspections })
  if (accepted.length > 0) {
    markDirty(draftKey)
    const next = [...current, ...accepted]
    useComposerAttachmentsStore.getState().setItems(draftKey, next)
    void writeStoredDraftAttachments(draftKey, toStoredDraftAttachments(next))
  }
  useComposerAttachmentsStore
    .getState()
    .setNotice(draftKey, buildIngestNotice(translate, accepted.length, skips))
}
