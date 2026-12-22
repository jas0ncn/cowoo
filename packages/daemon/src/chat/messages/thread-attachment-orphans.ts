import { rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { isFolderAttachment, type MessageAttachment, type QueuedTurnItem } from '@cowoo/shared'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { resolveThreadAttachmentPath } from '../../workspace/thread-attachments.js'

export function cleanOrphanThreadAttachments(
  paths: CowooPaths,
  db: DatabaseSync,
  threadId: string,
  attachments: readonly MessageAttachment[],
  remainingQueue: readonly QueuedTurnItem[]
): void {
  if (attachments.length === 0) return
  const referencedInQueue = new Set(
    remainingQueue.flatMap((item) => item.attachments?.map((attachment) => attachment.id) ?? [])
  )
  const rows = db
    .prepare(
      `SELECT attachments_json FROM messages
       WHERE thread_id = ? AND attachments_json IS NOT NULL AND attachments_json <> '[]'`
    )
    .all(threadId) as Array<{ attachments_json: string }>
  const referencedInDb = new Set<string>()
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.attachments_json) as Array<{ id?: string }>
      if (!Array.isArray(parsed)) continue
      for (const item of parsed) {
        if (typeof item?.id === 'string') referencedInDb.add(item.id)
      }
    } catch {
      // Ignore malformed attachment metadata.
    }
  }
  for (const attachment of attachments) {
    if (isFolderAttachment(attachment)) continue
    if (referencedInDb.has(attachment.id) || referencedInQueue.has(attachment.id)) continue
    try {
      const filePath = resolveThreadAttachmentPath(paths, threadId, attachment.id)
      void rm(filePath, { force: true }).catch(() => undefined)
    } catch {
      // Invalid ids are skipped.
    }
  }
}
