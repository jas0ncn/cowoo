import type { DaemonRuntimeInfo, MessageAttachment } from '@cowoo/shared'
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EMPTY_ATTACHMENTS,
  isPendingFolderAttachment,
  useComposerAttachmentsStore,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import {
  readStoredDraftAttachments,
  writeStoredDraftAttachments
} from '@/state/composer-draft-attachments'
import {
  buildIngestNotice,
  extractClipboardFiles,
  inspectPaths,
  validateCandidates,
  type DroppedFileCandidate,
  type TranslateFn
} from './composer-attachment-ingest'
import { uploadComposerAttachments } from './composer-attachment-upload'
import { closeDraftPdfTabs } from './close-draft-pdf-tabs'
import {
  appendComposerFolderPaths,
  fromStoredDraftAttachments,
  revalidatePendingFolders,
  toStoredDraftAttachments
} from './composer-draft-attachment-sync'

const hydratedKeys = new Set<string>()
const dirtyKeys = new Set<string>()

function markDirty(draftKey: string): void {
  dirtyKeys.add(draftKey)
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
  translate: TranslateFn
): Promise<void> {
  const candidates = asCandidates(incoming)
  if (candidates.length === 0) return
  const inspections = await inspectPaths(candidates.map((item) => item.localPath).filter(Boolean))
  const current = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
  const { accepted, skips } = validateCandidates({ current, incoming: candidates, inspections })
  if (accepted.length > 0) {
    dirtyKeys.add(draftKey)
    const next = [...current, ...accepted]
    useComposerAttachmentsStore.getState().setItems(draftKey, next)
    void writeStoredDraftAttachments(draftKey, toStoredDraftAttachments(next))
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

export async function hydrateComposerDraftAttachments(
  draftKey: string,
  getTranslate: () => TranslateFn,
  isCancelled: () => boolean
): Promise<void> {
  if (hydratedKeys.has(draftKey)) return
  const stored = await readStoredDraftAttachments(draftKey)
  if (isCancelled() || hydratedKeys.has(draftKey)) return
  hydratedKeys.add(draftKey)
  if (dirtyKeys.has(draftKey) || stored.length === 0) return
  const restored = fromStoredDraftAttachments(stored)
  useComposerAttachmentsStore.getState().setItems(draftKey, restored)
  if (restored.some(isPendingFolderAttachment)) {
    void revalidatePendingFolders(draftKey, getTranslate())
  }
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

  const translate = useCallback<TranslateFn>(
    (key, defaultValue, params) => t(key, { defaultValue, ...params }),
    [t]
  )
  const translateRef = useRef(translate)
  translateRef.current = translate

  useEffect(() => {
    let cancelled = false
    void hydrateComposerDraftAttachments(
      draftKey,
      () => translateRef.current,
      () => cancelled
    )
    return () => {
      cancelled = true
    }
  }, [draftKey])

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

  const addFolderPaths = useCallback(
    (paths: readonly string[]) => {
      void appendComposerFolderPaths(draftKey, paths, translate, markDirty)
    },
    [draftKey, translate]
  )

  const revalidateFolders = useCallback(
    () => revalidatePendingFolders(draftKey, translate),
    [draftKey, translate]
  )

  const removeAttachment = useCallback(
    (localId: string) => {
      dirtyKeys.add(draftKey)
      const prev = useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []
      const target = prev.find((item) => item.localId === localId)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      closeDraftPdfTabs(draftKey, new Set([localId]))
      const next = prev.filter((item) => item.localId !== localId)
      useComposerAttachmentsStore.getState().setItems(draftKey, next)
      void writeStoredDraftAttachments(draftKey, toStoredDraftAttachments(next))
      if (
        target &&
        isPendingFolderAttachment(target) &&
        target.invalid &&
        !next.some((item) => isPendingFolderAttachment(item) && item.invalid)
      ) {
        useComposerAttachmentsStore.getState().setNotice(draftKey, null)
      }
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
      closeDraftPdfTabs(draftKey, sentIds)
      const next = prev.filter((item) => !sentIds.has(item.localId))
      useComposerAttachmentsStore.getState().setItems(draftKey, next)
      void writeStoredDraftAttachments(draftKey, toStoredDraftAttachments(next))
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

  const hasInvalidFolders = items.some((item) => isPendingFolderAttachment(item) && item.invalid)

  return {
    items,
    hasInvalidFolders,
    notice,
    isSubmitting,
    addFiles,
    addCandidates,
    addFolderPaths,
    revalidateFolders,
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
