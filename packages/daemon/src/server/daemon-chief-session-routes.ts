import {
  CHIEF_THREAD_ID,
  SendChiefMessageInputSchema,
  ThreadMessageCursorSchema
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { listThreadMessagePage } from '../chat/messages/thread-message-store.js'
import type { ChiefSessionService } from '../chief/chief-session.js'
import type { PrivateInquiryService } from '../chief/private-inquiry-service.js'
import { PrivateInquiryError } from '../chief/private-inquiry-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { rowToMessage, type MessageRow } from '../db/row-mappers.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerChiefSessionRoutes(
  app: Hono,
  db: DatabaseSync,
  session: ChiefSessionService,
  runner: ThreadTurnRunner,
  inquiries?: PrivateInquiryService
): void {
  app.get('/api/chief/session', (c) => c.json(session.get()))

  app.get('/api/chief/messages', (c) => {
    const cursor = ThreadMessageCursorSchema.optional().safeParse(c.req.query('cursor'))
    if (!cursor.success) return c.json({ error: 'Invalid message cursor' }, 400)
    const page = listThreadMessagePage(db, CHIEF_THREAD_ID, cursor.data, true)
    return c.json({
      ...page,
      messages: page.messages.map((message) => runner.activeMessageSnapshot(message))
    })
  })

  app.get('/api/chief/messages/:messageId', (c) => {
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND thread_id = ? AND turn_anchor = 0')
      .get(c.req.param('messageId'), CHIEF_THREAD_ID) as MessageRow | undefined
    if (!row) return c.json({ error: 'Message not found' }, 404)
    return c.json({ message: runner.activeMessageSnapshot(rowToMessage(row)) })
  })

  app.get('/api/chief/interactions', (c) =>
    c.json({ interactions: runner.listThreadInteractions(CHIEF_THREAD_ID) })
  )

  // Verification record: only the Owner (desktop) reads this; never exposed via project routes.
  if (inquiries) {
    app.get('/api/chief/private-inquiries', (c) =>
      c.json({ inquiries: inquiries.store.listCoordinations() })
    )
    app.get('/api/chief/private-inquiries/:id', (c) => {
      try {
        return c.json(inquiries.store.readRecord(c.req.param('id'), 'user'))
      } catch (error) {
        if (error instanceof PrivateInquiryError && error.code === 'not_found')
          return c.json({ error: 'Not found' }, 404)
        throw error
      }
    })
    app.post('/api/chief/private-inquiries/:id/cancel', (c) => {
      inquiries.cancel(c.req.param('id'), 'cancelled')
      return c.json({ ok: true })
    })
  }

  app.post('/api/chief/abort', (c) => c.json({ aborted: session.abort() }))
  app.post('/api/chief/messages/:messageId/abort', (c) =>
    c.json({ aborted: runner.abortTurn(CHIEF_THREAD_ID, c.req.param('messageId')) })
  )

  app.post('/api/chief/messages', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = SendChiefMessageInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      return c.json({ userMessage: session.send(parsed.data) }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })
}
