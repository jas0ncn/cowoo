import type { Agent, DaemonRuntimeInfo, MessageImageAttachment } from '@cowoo/shared'
import { useRef, useState } from 'react'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { clearSentDraft } from '@/state/composer-drafts'
import { selectedReasoningByAgent } from '@/state/composer-reasoning'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { PendingComposerImage } from './use-composer-images'

export function useComposerSubmit(params: {
  readonly projectId: string
  readonly threadId: string
  readonly draftKey: string
  readonly draft: string
  readonly recipients: readonly Agent[]
  readonly images: readonly PendingComposerImage[]
  readonly canSend: boolean
  uploadAll(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    items: readonly PendingComposerImage[]
  ): Promise<MessageImageAttachment[]>
  clearImages(sentImages: readonly PendingComposerImage[]): void
  onResetPicker(): void
  onError(message: string): void
}) {
  const opening = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const submit = useLatestCallback(async () => {
    const trimmed = params.draft.trim()
    const daemon = useWorkspaceStore.getState().daemon
    const primary = params.recipients[0]
    if (!primary || !daemon || opening.current || !params.canSend) {
      return
    }
    opening.current = true
    setIsSubmitting(true)
    params.onError('')
    try {
      const diffRefs = useComposerDiffRefsStore.getState().refsByDraft[params.draftKey] ?? []
      params.onResetPicker()
      const id =
        params.threadId ||
        (await useWorkspaceStore.getState().ensureDirectThread(params.projectId, primary.id)).id
      const uploaded = await params.uploadAll(daemon, id, params.images)
      const targetAgentIds = params.recipients.map((agent) => agent.id)
      await useThreadMessagesStore
        .getState()
        .sendMessage(
          daemon,
          id,
          primary.id,
          trimmed,
          selectedReasoningByAgent(params.recipients, params.draftKey),
          uploaded,
          targetAgentIds,
          diffRefs
        )
      if (!useThreadMessagesStore.getState().errorByThread[id]) {
        clearSentDraft(params.draftKey, params.draft)
        params.clearImages(params.images)
        useComposerDiffRefsStore.getState().removeDiffRefs(
          params.draftKey,
          diffRefs.map((ref) => ref.id)
        )
      }
    } catch (error) {
      params.onError(error instanceof Error ? error.message : String(error))
    } finally {
      opening.current = false
      setIsSubmitting(false)
    }
  })

  return { submit, isSubmitting }
}
