import type { Hono } from 'hono'
import { WOO_PLAN_OPERATIONS } from '@cowoo/shared'
import { runPlanAction } from '../woo/planner/plan-actions.js'
import type { PlanStore } from '../woo/planner/plan-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerPlanRoutes(app: Hono, store: PlanStore, changed: () => void) {
  app.get('/api/woo/items', (c) => c.json({ items: store.list() }))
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
