import type { DatabaseSync } from 'node:sqlite'
import { isFolderAttachment, isImageAttachment, type MessageAttachment } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { resolveThreadAttachmentPath } from './thread-attachments.js'

function parseMessageAttachmentsJson(raw: string | null | undefined): MessageAttachment[] {
  if (!raw || raw === '[]') return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as MessageAttachment[]) : []
  } catch {
    return []
  }
}

export function hasThreadAttachments(db: DatabaseSync, threadId: string): boolean {
  const rows = db
    .prepare(
      `SELECT attachments_json FROM messages
       WHERE thread_id = ?
         AND attachments_json IS NOT NULL
         AND attachments_json <> '[]'`
    )
    .all(threadId) as Array<{ attachments_json: string }>
  return rows.some((row) => parseMessageAttachmentsJson(row.attachments_json).length > 0)
}

export type ThreadAttachmentMessageRef =
  | {
      readonly id: string
      readonly name: string
      readonly kind: 'image' | 'file'
      readonly mimeType: string
      readonly size: number
      readonly isText?: boolean
      readonly sourceHint?: string
      readonly path: string
      readonly messageId: string
      readonly createdAt: number
    }
  | {
      readonly id: string
      readonly name: string
      readonly kind: 'folder'
      readonly path: string
      readonly entryCount?: number
      readonly entryCountTruncated?: boolean
      readonly sourceHint?: string
      readonly isSymlink?: boolean
      readonly resolvedPath?: string
      readonly messageId: string
      readonly createdAt: number
    }

export function listReferencedThreadAttachments(
  paths: CowooPaths,
  db: DatabaseSync,
  threadId: string
): ThreadAttachmentMessageRef[] {
  const rows = db
    .prepare(
      `SELECT id, attachments_json, created_at FROM messages
       WHERE thread_id = ?
         AND attachments_json IS NOT NULL
         AND attachments_json <> '[]'
       ORDER BY created_at ASC, id ASC`
    )
    .all(threadId) as Array<{ id: string; attachments_json: string; created_at: number }>

  const out: ThreadAttachmentMessageRef[] = []
  for (const row of rows) {
    for (const attachment of parseMessageAttachmentsJson(row.attachments_json)) {
      if (isFolderAttachment(attachment)) {
        out.push({
          id: attachment.id,
          name: attachment.name,
          kind: 'folder',
          path: attachment.path,
          ...(attachment.entryCount != null ? { entryCount: attachment.entryCount } : {}),
          ...(attachment.entryCountTruncated != null
            ? { entryCountTruncated: attachment.entryCountTruncated }
            : {}),
          ...(attachment.sourceHint ? { sourceHint: attachment.sourceHint } : {}),
          ...(attachment.isSymlink != null ? { isSymlink: attachment.isSymlink } : {}),
          ...(attachment.resolvedPath ? { resolvedPath: attachment.resolvedPath } : {}),
          messageId: row.id,
          createdAt: row.created_at
        })
        continue
      }
      let path: string
      try {
        path = resolveThreadAttachmentPath(paths, threadId, attachment.id)
      } catch {
        continue
      }
      out.push({
        id: attachment.id,
        name: attachment.name,
        kind: isImageAttachment(attachment) ? 'image' : 'file',
        mimeType: attachment.mimeType,
        size: attachment.size,
        ...(!isImageAttachment(attachment) && attachment.isText !== undefined
          ? { isText: attachment.isText }
          : {}),
        ...(!isImageAttachment(attachment) && attachment.sourceHint
          ? { sourceHint: attachment.sourceHint }
          : {}),
        path,
        messageId: row.id,
        createdAt: row.created_at
      })
    }
  }
  return out
}

export function findReferencedThreadAttachment(
  paths: CowooPaths,
  db: DatabaseSync,
  threadId: string,
  attachmentId: string
): ThreadAttachmentMessageRef | null {
  return (
    listReferencedThreadAttachments(paths, db, threadId).find((item) => item.id === attachmentId) ??
    null
  )
}
