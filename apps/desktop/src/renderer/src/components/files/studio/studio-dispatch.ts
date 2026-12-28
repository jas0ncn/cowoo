import {
  formatStructuredAgentMention,
  isThreadArchived,
  type ArtifactSelectionRef,
  type DaemonRuntimeInfo,
  type MessageAttachment
} from '@cowoo/shared'
import { deleteAttachmentOrphans } from '@/components/thread/composer-attachment-upload'
import {
  useComposerArtifactRefsStore,
  type PendingArtifactSelection
} from '@/state/composer-artifact-refs'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { composerDraftKey, readComposerDraft, writeComposerDraft } from '@/state/composer-drafts'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'

async function uploadPngBlob(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  blob: Blob,
  name: string
): Promise<MessageAttachment> {
  const params = new URLSearchParams({ name })
  const response = await fetch(
    `http://${daemon.host}:${daemon.port}/api/threads/${encodeURIComponent(threadId)}/attachments?${params}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${daemon.token}`,
        'Content-Type': blob.type || 'image/png'
      },
      body: blob
    }
  )
  if (!response.ok) {
    throw new Error(`Attachment upload failed (${response.status})`)
  }
  const payload = (await response.json()) as { attachment: MessageAttachment }
  return payload.attachment
}

export async function uploadArtifactSelectionAttachments(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  selections: readonly PendingArtifactSelection[]
): Promise<{ refs: ArtifactSelectionRef[]; attachments: MessageAttachment[] }> {
  const attachments: MessageAttachment[] = []
  const uploadedByBlob = new Map<Blob, MessageAttachment>()
  const refs: ArtifactSelectionRef[] = []

  async function uploadOnce(blob: Blob, name: string): Promise<MessageAttachment> {
    const cached = uploadedByBlob.get(blob)
    if (cached) return cached
    const uploaded = await uploadPngBlob(daemon, threadId, blob, name)
    uploadedByBlob.set(blob, uploaded)
    attachments.push(uploaded)
    return uploaded
  }

  try {
    for (const item of selections) {
      let ref = item.ref
      if (ref.kind === 'image-region') {
        let previewAttachmentId = ref.previewAttachmentId
        let maskAttachmentId = ref.maskAttachmentId
        if (item.previewBlob) {
          const uploaded = await uploadOnce(
            item.previewBlob,
            `${ref.fileName.replace(/\.[^.]+$/, '')}-selection.png`
          )
          previewAttachmentId = uploaded.id
        }
        if (item.maskBlob) {
          const uploaded = await uploadOnce(
            item.maskBlob,
            `${ref.fileName.replace(/\.[^.]+$/, '')}-mask.png`
          )
          maskAttachmentId = uploaded.id
        }
        ref = {
          ...ref,
          ...(previewAttachmentId ? { previewAttachmentId } : {}),
          ...(maskAttachmentId ? { maskAttachmentId } : {})
        }
      } else if (ref.kind === 'video-range') {
        let frameAttachmentId = ref.frameAttachmentId
        let endFrameAttachmentId = ref.endFrameAttachmentId
        if (item.previewBlob) {
          const uploaded = await uploadOnce(
            item.previewBlob,
            `${ref.fileName.replace(/\.[^.]+$/, '')}-frame.png`
          )
          frameAttachmentId = uploaded.id
        }
        if (item.endFrameBlob) {
          const uploaded = await uploadOnce(
            item.endFrameBlob,
            `${ref.fileName.replace(/\.[^.]+$/, '')}-end-frame.png`
          )
          endFrameAttachmentId = uploaded.id
        }
        ref = {
          ...ref,
          ...(frameAttachmentId ? { frameAttachmentId } : {}),
          ...(endFrameAttachmentId ? { endFrameAttachmentId } : {})
        }
      }
      refs.push(ref)
    }
    return { refs, attachments }
  } catch (error) {
    if (attachments.length > 0) {
      await deleteAttachmentOrphans(
        daemon,
        threadId,
        attachments.map((item) => item.id)
      )
    }
    throw error
  }
}

export async function dispatchStudioSelections(params: {
  readonly mode: 'composer' | 'send'
  readonly projectId: string
  readonly threadId: string | null
  readonly selections: readonly Omit<PendingArtifactSelection, 'previewUrl'>[]
  readonly instruction: string
  readonly targetAgentId?: string
}): Promise<{ ok: boolean; error?: string }> {
  if (params.selections.length === 0) return { ok: false, error: 'No selection' }
  const workspace = useWorkspaceStore.getState()
  const threadId = params.threadId ?? workspace.activeThreadId
  if (!threadId) return { ok: false, error: 'No active thread' }
  const thread = workspace.threadsByProject[params.projectId]?.find((item) => item.id === threadId)
  if (!thread || isThreadArchived(thread)) return { ok: false, error: 'Thread is archived' }

  const draftKey = composerDraftKey(params.projectId, threadId, thread.directAgentId ?? undefined)
  if (params.mode === 'composer') {
    const store = useComposerArtifactRefsStore.getState()
    for (const item of params.selections) {
      store.addSelection(draftKey, item)
    }
    if (params.instruction.trim()) {
      const existing = readComposerDraft(draftKey)
      writeComposerDraft(
        draftKey,
        [existing.trimEnd(), params.instruction.trim()].filter(Boolean).join('\n')
      )
    }
    useComposerDiffRefsStore.getState().requestComposerFocus(draftKey)
    return { ok: true }
  }

  const daemon = workspace.daemon
  if (!daemon) return { ok: false, error: 'Daemon disconnected' }
  const agents = (workspace.agentsByProject[params.projectId] ?? []).filter(
    (a) => a.archivedAt == null
  )
  const target =
    agents.find((a) => a.id === (thread.directAgentId ?? params.targetAgentId)) ?? agents[0]
  if (!target) return { ok: false, error: 'No available agent' }

  const { refs, attachments } = await uploadArtifactSelectionAttachments(
    daemon,
    threadId,
    params.selections
  )
  const trimmed = params.instruction.trim()
  const mentionPrefix = thread.directAgentId ? '' : `${formatStructuredAgentMention(target.name)} `
  const content = `${mentionPrefix}${trimmed}`.trim()
  const messageId = await useThreadMessagesStore
    .getState()
    .sendMessage(
      daemon,
      threadId,
      target.id,
      content,
      undefined,
      attachments,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      refs
    )
  if (!messageId) {
    if (attachments.length > 0) {
      await deleteAttachmentOrphans(
        daemon,
        threadId,
        attachments.map((item) => item.id)
      )
    }
    return {
      ok: false,
      error: useThreadMessagesStore.getState().errorByThread[threadId] ?? 'Failed to send'
    }
  }
  return { ok: true }
}

export function dispatchStudioSelection(params: {
  readonly mode: 'composer' | 'send'
  readonly projectId: string
  readonly threadId: string | null
  readonly selection: Omit<PendingArtifactSelection, 'previewUrl'>
  readonly instruction: string
  readonly targetAgentId?: string
}) {
  const { selection, ...rest } = params
  return dispatchStudioSelections({ ...rest, selections: [selection] })
}
