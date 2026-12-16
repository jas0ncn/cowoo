import type { DaemonRuntimeInfo, MessageAttachment } from '@cowoo/shared'
import type { PendingComposerAttachment } from '@/state/composer-attachments-store'
import { hasDuplicateBasename } from './file-attachment-meta'

export async function deleteAttachmentOrphans(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  ids: readonly string[],
  signal?: AbortSignal
): Promise<void> {
  await Promise.all(
    ids.map((id) =>
      fetch(`http://${daemon.host}:${daemon.port}/api/threads/${threadId}/attachments/${id}`, {
        method: 'DELETE',
        signal,
        headers: { Authorization: `Bearer ${daemon.token}` }
      }).catch(() => undefined)
    )
  )
}

export async function uploadComposerAttachments(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  pending: readonly PendingComposerAttachment[],
  signal?: AbortSignal
): Promise<MessageAttachment[]> {
  if (pending.length === 0) return []
  const uploaded: MessageAttachment[] = []
  try {
    for (const item of pending) {
      const params = new URLSearchParams({ name: item.name })
      if (item.parentDir && hasDuplicateBasename(pending, item.name)) {
        params.set('sourceHint', item.parentDir)
      }
      const response = await fetch(
        `http://${daemon.host}:${daemon.port}/api/threads/${threadId}/attachments?${params}`,
        {
          method: 'POST',
          signal,
          headers: {
            Authorization: `Bearer ${daemon.token}`,
            'Content-Type': item.mimeType
          },
          body: item.file
        }
      )
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(payload?.error || `Attachment upload failed (${response.status})`)
      }
      const payload = (await response.json()) as { attachment: MessageAttachment }
      uploaded.push(payload.attachment)
    }
    return uploaded
  } catch (error) {
    await deleteAttachmentOrphans(
      daemon,
      threadId,
      uploaded.map((item) => item.id),
      signal ? AbortSignal.timeout(1500) : undefined
    )
    throw error
  }
}
