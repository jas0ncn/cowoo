import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  isFolderAttachment,
  type Agent,
  type DaemonRuntimeInfo,
  type MessageAttachment,
  type Thread
} from '@cowoo/shared'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { uploadArtifactSelectionAttachments } from '@/components/files/studio/studio-dispatch'
import { useComposerArtifactRefsStore } from '@/state/composer-artifact-refs'
import {
  isPendingFolderAttachment,
  useComposerAttachmentsStore,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import { setComposerQuote, useComposerQuotes } from '@/state/composer-quotes'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import {
  formatMarkdownComments,
  removeMarkdownComments,
  useMarkdownComments
} from '@/state/markdown-comments'
import { clearSentDraft, writeComposerDraft } from '@/state/composer-drafts'
import { selectedReasoningByAgent } from '@/state/composer-reasoning'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { deleteAttachmentOrphans } from './composer-attachment-upload'

export function useComposerSubmit(params: {
  readonly projectId: string
  readonly threadId: string
  readonly directAgentId?: string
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
  revalidateFolders?(): Promise<boolean>
  onSent?(messageId: string): void
  onResetPicker(): void
  onError(message: string): void
}) {
  const opening = useRef(false)
  const { t } = useTranslation()
  const isSubmitting = useComposerAttachmentsStore((s) =>
    Boolean(s.submittingByDraft[params.draftKey])
  )

  const submit = useLatestCallback(async () => {
    const hasInvalidFolders = params.attachments.some(
      (item) => isPendingFolderAttachment(item) && item.invalid
    )
    if (hasInvalidFolders) {
      useComposerAttachmentsStore.getState().setNotice(params.draftKey, {
        level: 'error',
        summary: t(
          'attachments.errInvalidFoldersBeforeSend',
          'Remove unavailable folders before sending.'
        )
      })
      return
    }
    const trimmed = params.draft.trim()
    const daemon = useWorkspaceStore.getState().daemon
    const woo = params.threadId === WOO_THREAD_ID
    const agentId = woo ? WOO_AGENT_ID : params.recipients[0]?.id
    if (!agentId || !daemon || opening.current || isSubmitting || !params.canSend) {
      return
    }
    const comments = useMarkdownComments.getState().drafts[params.draftKey] ?? []
    if (params.proposedMention && !comments.length) {
      writeComposerDraft(params.draftKey, params.proposedMention + params.draft)
      return
    }

    opening.current = true
    useComposerAttachmentsStore.getState().setSubmitting(params.draftKey, true)
    params.onError('')
    useComposerAttachmentsStore.getState().setNotice(params.draftKey, null)
    let threadId = params.threadId
    let taskThread: Thread | undefined
    let createdForSend = false
    let uploading = false
    let uploadedFileIds: string[] = []
    try {
      const quote = useComposerQuotes.getState().drafts[params.draftKey]
      const diffRefs = useComposerDiffRefsStore.getState().refsByDraft[params.draftKey] ?? []
      const artifactRefs =
        useComposerArtifactRefsStore.getState().refsByDraft[params.draftKey] ?? []
      params.onResetPicker()
      if (!threadId) {
        const workspace = useWorkspaceStore.getState()
        if (params.directAgentId) {
          threadId = (await workspace.ensureDirectThread(params.projectId, params.directAgentId)).id
        } else {
          createdForSend = !workspace.taskThreadDrafts[params.projectId]?.thread
          taskThread = await workspace.ensureTaskDraftThread(params.projectId)
          threadId = taskThread.id
        }
      }
      uploading = true
      const uploaded = await params.uploadAll(daemon, threadId, params.attachments)
      const selectionUpload = await uploadArtifactSelectionAttachments(
        daemon,
        threadId,
        artifactRefs
      )
      const allUploaded = [...uploaded, ...selectionUpload.attachments]
      uploadedFileIds = allUploaded
        .filter((item) => !isFolderAttachment(item))
        .map((item) => item.id)
      uploading = false
      const messageId = await useThreadMessagesStore
        .getState()
        .sendMessage(
          daemon,
          threadId,
          agentId,
          [(params.proposedMention ?? '') + trimmed, formatMarkdownComments(comments)]
            .filter(Boolean)
            .join('\n\n'),
          woo ? undefined : selectedReasoningByAgent(params.recipients, params.draftKey),
          allUploaded,
          undefined,
          diffRefs,
          quote,
          undefined,
          undefined,
          selectionUpload.refs
        )
      if (messageId) {
        if (quote && useComposerQuotes.getState().drafts[params.draftKey] === quote) {
          setComposerQuote(params.draftKey)
        }
        removeMarkdownComments(params.draftKey, comments)
        clearSentDraft(params.draftKey, params.draft)
        params.clearAttachments(params.attachments)
        useComposerDiffRefsStore.getState().removeDiffRefs(
          params.draftKey,
          diffRefs.map((ref) => ref.id)
        )
        useComposerArtifactRefsStore.getState().removeSelections(
          params.draftKey,
          artifactRefs.map((item) => item.ref.id)
        )
        params.onSent?.(messageId)
        if (taskThread) useWorkspaceStore.getState().finishTaskThreadDraft(taskThread)
      } else {
        if (uploadedFileIds.length > 0) {
          await deleteAttachmentOrphans(daemon, threadId, uploadedFileIds)
        }
        const errText = useThreadMessagesStore.getState().errorByThread[threadId] ?? ''
        if (
          params.attachments.some(isPendingFolderAttachment) &&
          /no longer available on disk|is not readable on disk|is not a directory/i.test(errText)
        ) {
          void params.revalidateFolders?.()
        }
        if (woo || taskThread) {
          params.onError(errText || t('workspace.error', 'Error'))
        }
      }
    } catch (error) {
      if (uploadedFileIds.length > 0 && threadId) {
        await deleteAttachmentOrphans(daemon, threadId, uploadedFileIds)
      }
      if (!uploading) {
        params.onError(error instanceof Error ? error.message : t('workspace.error', 'Error'))
        return
      }
      if (taskThread && createdForSend)
        await useWorkspaceStore.getState().discardEmptyTaskDraftThread(taskThread)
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
