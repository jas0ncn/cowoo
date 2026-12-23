import { todayPlans } from '../woo/planner/today-plans.js'
import { z } from 'zod'
import type { Hono } from 'hono'
import { WOO_PLAN_OPERATIONS } from '@cowoo/shared'
import { runPlanAction } from '../woo/planner/plan-actions.js'
import type { PlanStore } from '../woo/planner/plan-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerPlanRoutes(app: Hono, store: PlanStore, changed: () => void) {
  app.get('/api/woo/items', (c) => {
    const offset = Number(c.req.query('offset') ?? 0)
    if (!Number.isSafeInteger(offset) || offset < 0)
      return c.json({ error: 'Invalid offset.' }, 400)
    const rows = store.list(undefined, undefined, offset, 51)
    const closed = store.db
      .prepare(
        "SELECT data FROM woo_plans WHERE status IN ('completed','cancelled') ORDER BY json_extract(data,'$.updatedAt') DESC LIMIT 30"
      )
      .all()
      .map((row) => JSON.parse(String(row.data)))
    const unread = store.db
      .prepare(
        'SELECT message_id FROM woo_notifications WHERE read_at IS NULL ORDER BY delivered_at DESC LIMIT 100'
      )
      .all()
      .map((row) => row.message_id)
    const cards = store.db
      .prepare(`SELECT response_message_id AS messageId,p.id AS planId,p.rowid AS seq FROM woo_plans p
      JOIN woo_turns t ON t.request_message_id=json_extract(p.data,'$.sourceMessageId')
      WHERE t.source_message_id IS NULL AND t.response_message_id IS NOT NULL
      ORDER BY seq DESC LIMIT 100`)
      .all()
    const delivered = store.db
      .prepare(
        'SELECT message_id AS messageId, plan_id AS planId FROM woo_notifications ORDER BY delivered_at DESC LIMIT 100'
      )
      .all()
    return c.json({
      ...(offset === 0 && { today: todayPlans(store) }),
      items: rows.slice(0, 50),
      closed,
      unread,
      cards: [...cards, ...delivered.map((row) => ({ ...row, delivered: true }))],
      nextOffset: rows.length > 50 ? offset + 50 : null
    })
  })
  app.post('/api/woo/items/read', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const ids = z.array(z.string()).max(100).safeParse(body.data)
    if (!ids.success) return c.json({ error: 'Invalid notifications.' }, 400)
    const result = store.db
      .prepare(
        'UPDATE woo_notifications SET read_at=? WHERE read_at IS NULL AND message_id IN (SELECT value FROM json_each(?))'
      )
      .run(Date.now(), JSON.stringify(ids.data))
    if (result.changes) changed()
    return c.json({ ok: true })
  })
  for (const op of WOO_PLAN_OPERATIONS) {
    app.post('/api/woo/items/' + op.domain + '/' + op.action, async (c) => {
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      try {
        const result = runPlanAction(store, op.kind, op.action, body.data, null)
        if (op.effect === 'mutate') changed()
        return c.json(result)
      } catch (error) {
        return c.json({ error: String(error) }, 409)
      }
    })
  }
}
