import type { DaemonRuntimeInfo, MessageAttachment, MessageFolderAttachment } from '@cowoo/shared'
import {
  isPendingFolderAttachment,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import { hasDuplicateBasename } from './file-attachment-meta'
import { conversationApiPath } from '@/lib/daemon-client'

export async function deleteAttachmentOrphans(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  ids: readonly string[],
  signal?: AbortSignal
): Promise<void> {
  if (ids.length === 0) return
  await Promise.all(
    ids.map((id) =>
      fetch(
        `http://${daemon.host}:${daemon.port}${conversationApiPath(threadId)}/attachments/${id}`,
        {
          method: 'DELETE',
          signal,
          headers: { Authorization: `Bearer ${daemon.token}` }
        }
      ).catch(() => undefined)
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
  const results: MessageAttachment[] = []
  const uploadedFileIds: string[] = []
  try {
    for (const item of pending) {
      if (isPendingFolderAttachment(item)) {
        const sourceHint =
          item.parentDir && hasDuplicateBasename(pending, item.name)
            ? item.parentDir
            : item.sourceHint
        const folderAttachment: MessageFolderAttachment = {
          id: crypto.randomUUID(),
          kind: 'folder',
          name: item.name,
          path: item.path,
          ...(item.entryCount != null ? { entryCount: item.entryCount } : {}),
          ...(item.entryCountTruncated != null
            ? { entryCountTruncated: item.entryCountTruncated }
            : {}),
          ...(sourceHint ? { sourceHint } : {}),
          ...(item.isSymlink ? { isSymlink: true } : {}),
          ...(item.resolvedPath ? { resolvedPath: item.resolvedPath } : {})
        }
        results.push(folderAttachment)
        continue
      }

      const params = new URLSearchParams({ name: item.name })
      if (item.parentDir && hasDuplicateBasename(pending, item.name)) {
        params.set('sourceHint', item.parentDir)
      }
      const response = await fetch(
        `http://${daemon.host}:${daemon.port}${conversationApiPath(threadId)}/attachments?${params}`,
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
      results.push(payload.attachment)
      uploadedFileIds.push(payload.attachment.id)
    }
    return results
  } catch (error) {
    if (uploadedFileIds.length > 0) {
      await deleteAttachmentOrphans(
        daemon,
        threadId,
        uploadedFileIds,
        signal ? AbortSignal.timeout(1500) : undefined
      )
    }
    throw error
  }
}
