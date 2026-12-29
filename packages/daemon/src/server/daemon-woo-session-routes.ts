import { WOO_THREAD_ID, SendWooMessageInputSchema, ThreadMessageCursorSchema } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { listThreadMessagePage } from '../chat/messages/thread-message-store.js'
import type { WooSessionService } from '../woo/woo-session.js'
import type { PrivateInquiryService } from '../woo/private-inquiry-service.js'
import { PrivateInquiryError } from '../woo/private-inquiry-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { validateAndNormalizeFolderAttachments } from '../workspace/thread-folder-attachments.js'
import { rowToMessage, type MessageRow } from '../db/row-mappers.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerWooSessionRoutes(
  app: Hono,
  db: DatabaseSync,
  session: WooSessionService,
  runner: ThreadTurnRunner,
  inquiries?: PrivateInquiryService,
  sessionContextService?: SessionContextService
): void {
  app.get('/api/woo/session', (c) => c.json(session.get()))

  app.get('/api/woo/messages', (c) => {
    const cursor = ThreadMessageCursorSchema.optional().safeParse(c.req.query('cursor'))
    if (!cursor.success) return c.json({ error: 'Invalid message cursor' }, 400)
    const page = listThreadMessagePage(db, WOO_THREAD_ID, cursor.data, true)
    return c.json({
      ...page,
      messages: page.messages.map((message) => runner.activeMessageSnapshot(message))
    })
  })

  app.get('/api/woo/messages/:messageId', (c) => {
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND thread_id = ? AND turn_anchor = 0')
      .get(c.req.param('messageId'), WOO_THREAD_ID) as MessageRow | undefined
    if (!row) return c.json({ error: 'Message not found' }, 404)
    return c.json({ message: runner.activeMessageSnapshot(rowToMessage(row)) })
  })

  app.get('/api/woo/interactions', (c) =>
    c.json({ interactions: runner.listThreadInteractions(WOO_THREAD_ID) })
  )

  // Verification record: only the Owner (desktop) reads this; never exposed via project routes.
  if (inquiries) {
    app.get('/api/woo/private-inquiries', (c) =>
      c.json({ inquiries: inquiries.store.listCoordinations() })
    )
    app.get('/api/woo/private-inquiries/:id', (c) => {
      try {
        return c.json(inquiries.store.readRecord(c.req.param('id'), 'user'))
      } catch (error) {
        if (error instanceof PrivateInquiryError && error.code === 'not_found')
          return c.json({ error: 'Not found' }, 404)
        throw error
      }
    })
    app.post('/api/woo/private-inquiries/:id/cancel', (c) => {
      inquiries.cancel(c.req.param('id'), 'cancelled')
      return c.json({ ok: true })
    })
  }

  app.post('/api/woo/abort', (c) => c.json({ aborted: session.abort() }))
  app.post('/api/woo/messages/:messageId/abort', (c) =>
    c.json({ aborted: runner.abortTurn(WOO_THREAD_ID, c.req.param('messageId')) })
  )

  app.post('/api/woo/messages', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = SendWooMessageInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const attachments = parsed.data.attachments
        ? await validateAndNormalizeFolderAttachments(parsed.data.attachments)
        : undefined
      if (sessionContextService) {
        await sessionContextService.validateAndRecordThreadReferences(
          WOO_THREAD_ID,
          parsed.data.content
        )
      }
      const input = attachments ? { ...parsed.data, attachments } : parsed.data
      return c.json({ userMessage: session.send(input) }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })
}
