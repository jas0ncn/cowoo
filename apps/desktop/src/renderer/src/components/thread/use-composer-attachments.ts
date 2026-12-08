import type { DaemonRuntimeInfo, MessageAttachment } from '@cowoo/shared'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EMPTY_ATTACHMENTS,
  useComposerAttachmentsStore,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import {
  readStoredDraftAttachments,
  writeStoredDraftAttachments,
  type StoredDraftAttachment
} from '@/state/composer-draft-attachments'
import {
  buildIngestNotice,
  extractClipboardFiles,
  inspectPaths,
  validateCandidates,
  type DroppedFileCandidate
} from './composer-attachment-ingest'
import { uploadComposerAttachments } from './composer-attachment-upload'

const hydratedKeys = new Set<string>()
const dirtyKeys = new Set<string>()

function toStored(items: readonly PendingComposerAttachment[]): StoredDraftAttachment[] {
  return items.map(({ localId, name, mimeType, size, file, kind, dedupKey, sourceHint }) => ({
    localId,
    name,
    mimeType,
    size,
    file,
    kind,
    dedupKey,
    sourceHint
  }))
}

function asCandidates(incoming: readonly File[] | readonly DroppedFileCandidate[]) {
  if (incoming.length === 0) return [] as DroppedFileCandidate[]
  if ('isDirectoryEntry' in incoming[0]!) return incoming as readonly DroppedFileCandidate[]
  return (incoming as readonly File[]).map((file) => ({
    file,
    localPath: window.cowooDesktop?.getFilePath?.(file) ?? '',
    isDirectoryEntry: false
  }))
}

export async function appendComposerAttachmentFiles(
  draftKey: string,
  incoming: readonly File[] | readonly DroppedFileCandidate[],
  translate: (key: string, defaultValue: string, params?: Record<string, unknown>) => string
): Promise<void> {
  const candidates = asCandidates(incoming)
  if (candidates.length === 0) return
  const current = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
  const inspections = await inspectPaths(candidates.map((item) => item.localPath).filter(Boolean))
  const { accepted, skips } = validateCandidates({ current, incoming: candidates, inspections })
  if (accepted.length > 0) {
    dirtyKeys.add(draftKey)
    const next = [...current, ...accepted]
    useComposerAttachmentsStore.getState().setItems(draftKey, next)
    void writeStoredDraftAttachments(draftKey, toStored(next))
  }
  useComposerAttachmentsStore
    .getState()
    .setNotice(draftKey, buildIngestNotice(translate, accepted.length, skips))
}

export function appendComposerImageFiles(draftKey: string, incoming: readonly File[]): void {
  void appendComposerAttachmentFiles(draftKey, incoming, (_key, fallback, params) => {
    if (!params) return fallback
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
      fallback
    )
  })
}

export function useComposerAttachments(draftKey: string) {
  const { t } = useTranslation()
  const items = useComposerAttachmentsStore(
    (state) => state.itemsByDraft[draftKey] ?? EMPTY_ATTACHMENTS
  )
  const notice = useComposerAttachmentsStore((state) => state.noticeByDraft[draftKey] ?? null)
  const isSubmitting = useComposerAttachmentsStore((state) =>
    Boolean(state.submittingByDraft[draftKey])
  )

  useEffect(() => {
    if (hydratedKeys.has(draftKey)) return
    hydratedKeys.add(draftKey)
    let cancelled = false
    void readStoredDraftAttachments(draftKey).then((stored) => {
      if (cancelled || dirtyKeys.has(draftKey) || stored.length === 0) return
      const restored: PendingComposerAttachment[] = stored.map((item) => ({
        localId: item.localId,
        kind: item.kind === 'file' ? 'file' : 'image',
        file: item.file,
        previewUrl: item.kind === 'file' ? null : URL.createObjectURL(item.file),
        name: item.name,
        mimeType: item.mimeType,
        size: item.size,
        dedupKey: item.dedupKey ?? `blob:${item.name}:${item.size}:restored`,
        sourceHint: item.sourceHint
      }))
      useComposerAttachmentsStore.getState().setItems(draftKey, restored)
    })
    return () => {
      cancelled = true
    }
  }, [draftKey])

  const translate = useCallback(
    (key: string, defaultValue: string, params?: Record<string, unknown>) =>
      t(key, { defaultValue, ...params }),
    [t]
  )

  const addFiles = useCallback(
    (incoming: readonly File[]) => {
      void appendComposerAttachmentFiles(draftKey, incoming, translate)
    },
    [draftKey, translate]
  )

  const addCandidates = useCallback(
    (incoming: readonly DroppedFileCandidate[]) => {
      void appendComposerAttachmentFiles(draftKey, incoming, translate)
    },
    [draftKey, translate]
  )

  const removeAttachment = useCallback(
    (localId: string) => {
      dirtyKeys.add(draftKey)
      const prev = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
      const target = prev.find((item) => item.localId === localId)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      const next = prev.filter((item) => item.localId !== localId)
      useComposerAttachmentsStore.getState().setItems(draftKey, next)
      void writeStoredDraftAttachments(draftKey, toStored(next))
    },
    [draftKey]
  )

  const clearAttachments = useCallback(
    (sent: readonly PendingComposerAttachment[]) => {
      if (sent.length === 0) return
      const sentIds = new Set(sent.map((item) => item.localId))
      dirtyKeys.add(draftKey)
      const prev = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
      for (const item of prev) {
        if (sentIds.has(item.localId) && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
      const next = prev.filter((item) => !sentIds.has(item.localId))
      useComposerAttachmentsStore.getState().setItems(draftKey, next)
      void writeStoredDraftAttachments(draftKey, toStored(next))
      useComposerAttachmentsStore.getState().setNotice(draftKey, null)
    },
    [draftKey]
  )

  const dismissNotice = useCallback(() => {
    useComposerAttachmentsStore.getState().setNotice(draftKey, null)
  }, [draftKey])

  const uploadAll = useCallback(
    (
      daemon: DaemonRuntimeInfo,
      threadId: string,
      pending: readonly PendingComposerAttachment[]
    ): Promise<MessageAttachment[]> => uploadComposerAttachments(daemon, threadId, pending),
    []
  )

  return {
    items,
    notice,
    isSubmitting,
    addFiles,
    addCandidates,
    removeAttachment,
    clearAttachments,
    dismissNotice,
    uploadAll,
    containerHandlers: {
      onPasteCapture(event: React.ClipboardEvent<HTMLDivElement>) {
        const pasted = extractClipboardFiles(event.clipboardData)
        if (pasted.length > 0) {
          event.preventDefault()
          void appendComposerAttachmentFiles(draftKey, pasted, translate)
        }
      }
    }
  }
}
