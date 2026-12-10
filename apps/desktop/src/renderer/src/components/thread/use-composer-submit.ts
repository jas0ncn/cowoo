import type { Agent, DaemonRuntimeInfo, MessageAttachment } from '@cowoo/shared'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLatestCallback } from '@/lib/use-latest-callback'
import {
  useComposerAttachmentsStore,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { clearSentDraft, writeComposerDraft } from '@/state/composer-drafts'
import { selectedReasoningByAgent } from '@/state/composer-reasoning'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { deleteAttachmentOrphans } from './composer-attachment-upload'

export function useComposerSubmit(params: {
  readonly projectId: string
  readonly threadId: string
  readonly draftKey: string
  readonly draft: string
  readonly proposedMention?: string
  readonly recipients: readonly Agent[]
  readonly attachments: readonly PendingComposerAttachment[]
  readonly canSend: boolean
  uploadAll(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    items: readonly PendingComposerAttachment[]
  ): Promise<MessageAttachment[]>
  clearAttachments(sent: readonly PendingComposerAttachment[]): void
  onResetPicker(): void
  onError(message: string): void
}) {
  const opening = useRef(false)
  const { t } = useTranslation()
  const isSubmitting = useComposerAttachmentsStore((s) =>
    Boolean(s.submittingByDraft[params.draftKey])
  )

  const submit = useLatestCallback(async () => {
    const trimmed = params.draft.trim()
    const daemon = useWorkspaceStore.getState().daemon
    const primary = params.recipients[0]
    if (!primary || !daemon || opening.current || !params.canSend) {
      return
    }
    if (params.proposedMention) {
      writeComposerDraft(params.draftKey, params.proposedMention + params.draft)
      return
    }

    opening.current = true
    useComposerAttachmentsStore.getState().setSubmitting(params.draftKey, true)
    params.onError('')
    useComposerAttachmentsStore.getState().setNotice(params.draftKey, null)
    let threadId = params.threadId
    let uploadedIds: string[] = []
    try {
      const diffRefs = useComposerDiffRefsStore.getState().refsByDraft[params.draftKey] ?? []
      params.onResetPicker()
      if (!threadId) {
        threadId = (
          await useWorkspaceStore.getState().ensureDirectThread(params.projectId, primary.id)
        ).id
      }
      const uploaded = await params.uploadAll(daemon, threadId, params.attachments)
      uploadedIds = uploaded.map((item) => item.id)
      await useThreadMessagesStore
        .getState()
        .sendMessage(
          daemon,
          threadId,
          primary.id,
          trimmed,
          selectedReasoningByAgent(params.recipients, params.draftKey),
          uploaded,
          undefined,
          diffRefs
        )
      if (!useThreadMessagesStore.getState().errorByThread[threadId]) {
        clearSentDraft(params.draftKey, params.draft)
        params.clearAttachments(params.attachments)
        useComposerDiffRefsStore.getState().removeDiffRefs(
          params.draftKey,
          diffRefs.map((ref) => ref.id)
        )
      } else if (uploadedIds.length > 0) {
        await deleteAttachmentOrphans(daemon, threadId, uploadedIds)
      }
    } catch {
      if (uploadedIds.length > 0 && threadId) {
        await deleteAttachmentOrphans(daemon, threadId, uploadedIds)
      }
      const summary = t(
        'attachments.errUploadFailed',
        'Could not upload attachments. Your draft and files were kept—try sending again.'
      )
      params.onError(summary)
      useComposerAttachmentsStore.getState().setNotice(params.draftKey, {
        level: 'error',
        summary
      })
    } finally {
      opening.current = false
      useComposerAttachmentsStore.getState().setSubmitting(params.draftKey, false)
    }
  })

  return { submit, isSubmitting }
}
