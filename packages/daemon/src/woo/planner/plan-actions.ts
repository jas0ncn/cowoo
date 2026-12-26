import {
  WOO_PLAN_OPERATIONS,
  WooPlanInputs,
  WooPlanCreate,
  type WooPlan,
  type WooPlanVerb
} from '@cowoo/shared'
import { z } from 'zod'
import type { PlanStore } from './plan-store.js'

export const planTools = WOO_PLAN_OPERATIONS.map((op) => ({
  name: op.name,
  description: op.summary,
  inputSchema: z.toJSONSchema(WooPlanInputs[op.action], { io: 'input' })
}))

export function runPlanAction(
  store: PlanStore,
  kind: WooPlan['kind'],
  verb: WooPlanVerb,
  args: unknown,
  requestId: string | null
) {
  if (verb === 'create') {
    const data = WooPlanInputs.create.parse(args)
    return store.create(WooPlanCreate.parse({ ...data, kind }), 'owner', requestId)
  }
  if (verb === 'list') {
    const { status, offset, limit } = WooPlanInputs.list.parse(args)
    const rows = store.list(kind, status, offset, limit + 1)
    return { items: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null }
  }
  const input = WooPlanInputs[verb].parse(args)
  const item = store.get(input.id)
  if (item.kind !== kind) throw new Error('Unexpected item kind.')
  if (verb === 'get') return item
  if (verb === 'history') return { events: store.history(item.id) }
  if (verb === 'update') return store.edit(WooPlanInputs.update.parse(args))
  return store.transition({ ...WooPlanInputs[verb].parse(args), action: verb })
}
