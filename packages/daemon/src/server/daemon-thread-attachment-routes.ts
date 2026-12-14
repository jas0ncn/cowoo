import { CHIEF_THREAD_ID, isThreadArchived } from '@cowoo/shared'
import type { Context, Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { rm } from 'node:fs/promises'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { streamRegularFileRange } from '../workspace/file-range-stream.js'
import {
  MAX_FILE_ATTACHMENT_BYTES,
  openThreadAttachment,
  resolveThreadAttachmentPath,
  SAFE_ATTACHMENT_ID,
  saveThreadAttachment,
  statThreadAttachment
} from '../workspace/thread-attachments.js'

function isAttachmentReferenced(
  db: DatabaseSync,
  turnRunner: Pick<ThreadTurnRunner, 'listThreadQueue'>,
  threadId: string,
  attachmentId: string
): boolean {
  const rows = db
    .prepare(
      `SELECT attachments_json FROM messages
       WHERE thread_id = ? AND attachments_json IS NOT NULL AND attachments_json <> '[]'`
    )
    .all(threadId) as Array<{ attachments_json: string }>
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.attachments_json) as Array<{ id?: string }>
      if (Array.isArray(parsed) && parsed.some((item) => item?.id === attachmentId)) return true
    } catch {
      // Ignore malformed attachment metadata.
    }
  }
  return turnRunner
    .listThreadQueue(threadId)
    .some((item) => item.attachments?.some((attachment) => attachment.id === attachmentId))
}

export function registerThreadAttachmentRoutes(
  app: Hono,
  deps: {
    readonly paths: CowooPaths
    readonly db: DatabaseSync
    readonly repository: ProjectRepository
    readonly turnRunner: ThreadTurnRunner
  },
  chief = false
): void {
  const { paths, db, repository, turnRunner } = deps
  const base = chief ? '/api/chief/attachments' : '/api/threads/:threadId/attachments'
  const getThreadId = (c: Context) => (chief ? CHIEF_THREAD_ID : c.req.param('threadId')!)

  app.post(base, async (c) => {
    const threadId = getThreadId(c)
    const thread = repository.getThreadById(threadId)
    if (!thread) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    if (isThreadArchived(thread)) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    const contentLengthHeader = c.req.header('content-length')
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader)
      if (Number.isFinite(contentLength) && contentLength > MAX_FILE_ATTACHMENT_BYTES) {
        return c.json({ error: 'Attachment exceeds the 20 MB limit.' }, 413)
      }
    }
    const contentType = c.req.header('content-type') ?? ''
    const name = c.req.query('name')
    const sourceHint = c.req.query('sourceHint')
    try {
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      const attachment = await saveThreadAttachment(paths, threadId, {
        name,
        mimeType: contentType,
        bytes,
        sourceHint
      })
      return c.json({ attachment }, 201)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/exceeds the (8|20) MB limit/i.test(message)) {
        return c.json({ error: message }, 413)
      }
      return c.json({ error: message }, 400)
    }
  })

  app.on(['GET', 'HEAD'], `${base}/:attachmentId`, async (c) => {
    const threadId = getThreadId(c)
    const attachmentId = c.req.param('attachmentId')!
    if (!repository.getThreadById(threadId)) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    if (!SAFE_ATTACHMENT_ID.test(attachmentId)) {
      return c.json({ error: 'Invalid attachment id' }, 400)
    }
    try {
      const { handle, size, mimeType, isImage } = await openThreadAttachment(
        paths,
        threadId,
        attachmentId
      )
      return await streamRegularFileRange({
        handle,
        size,
        maxBytes: MAX_FILE_ATTACHMENT_BYTES,
        mimeType,
        request: c.req.raw,
        extraHeaders: {
          'Cache-Control': 'private, max-age=31536000, immutable',
          ...(isImage ? {} : { 'Content-Disposition': 'attachment' })
        }
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ error: 'Attachment not found' }, 404)
      }
      return c.json(
        { error: error instanceof Error ? error.message : 'Attachment unavailable' },
        400
      )
    }
  })

  app.get(`${base}/:attachmentId/meta`, async (c) => {
    const threadId = getThreadId(c)
    const attachmentId = c.req.param('attachmentId')!
    if (!repository.getThreadById(threadId)) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    if (!SAFE_ATTACHMENT_ID.test(attachmentId)) {
      return c.json({ error: 'Invalid attachment id' }, 400)
    }
    try {
      const meta = await statThreadAttachment(paths, threadId, attachmentId)
      return c.json(meta)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ error: 'Attachment not found' }, 404)
      }
      return c.json(
        { error: error instanceof Error ? error.message : 'Attachment unavailable' },
        400
      )
    }
  })

  app.delete(`${base}/:attachmentId`, async (c) => {
    const threadId = getThreadId(c)
    const attachmentId = c.req.param('attachmentId')!
    const thread = repository.getThreadById(threadId)
    if (!thread) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    if (isThreadArchived(thread)) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    if (!SAFE_ATTACHMENT_ID.test(attachmentId)) {
      return c.json({ error: 'Invalid attachment id' }, 400)
    }
    if (isAttachmentReferenced(db, turnRunner, threadId, attachmentId)) {
      return c.json({ error: 'Attachment is still referenced' }, 409)
    }
    try {
      const filePath = resolveThreadAttachmentPath(paths, threadId, attachmentId)
      await rm(filePath, { force: true })
      return c.json({ ok: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ ok: true })
      }
      return c.json(
        { error: error instanceof Error ? error.message : 'Attachment unavailable' },
        400
      )
    }
  })
}
