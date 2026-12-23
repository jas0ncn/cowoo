import { WooPlanRevision, WooPlanCreate, WOO_OPERATIONS } from '@cowoo/shared'
import { briefingPreview } from './briefing-service.js'
import { z } from 'zod'
import type { PlanStore } from './plan-store.js'
import type { FollowUpPatrol } from '../follow-ups/follow-up-patrol.js'
import type { PrivateInquiryService } from '../private-inquiry-service.js'
import { getWooWorkReplacement } from '../woo-work-goals.js'
import { readWooDispatchReceipt } from '../woo-work-dispatch.js'
import { getWooDispatchTarget, readWooThreadEvidence } from '../woo-work.js'
import type { WooRole } from '../woo-access.js'

const empty = z.strictObject({})
const progress = WooPlanRevision.extend({
  completionQuote: z.string().trim().min(1).max(500).optional(),
  completionMessageId: z.string().min(1).optional(),
  progress: z.string().trim().min(1).max(1000),
  nextCheckAt: z.number().int().positive()
})
const observe = z.strictObject({
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  title: z.string().trim().min(1).max(160)
})
const inputs = {
  plan_preview: WooPlanRevision.pick({ id: true }),
  woo_track_progress: progress,
  woo_check_progress: WooPlanRevision,
  woo_observe: observe,
  woo_patrol_status: empty,
  woo_patrol_history: empty,
  woo_patrol_run: empty
}
export const patrolTools = Object.entries(inputs).map(([name, schema]) => ({
  name,
  description: WOO_OPERATIONS.find((x) => x.name === name)!.summary,
  inputSchema: z.toJSONSchema(schema, { io: 'input' })
}))

export interface PatrolActions {
  store: PlanStore
  patrol: FollowUpPatrol
  changed: () => void
}
export async function runPatrolAction(
  { store, patrol }: PatrolActions,
  privateService: PrivateInquiryService | undefined,
  role: WooRole | undefined,
  turnId: string,
  name: string,
  args: unknown
) {
  const now = store.now()
  if (name === 'plan_preview') {
    const item = store.get(inputs.plan_preview.parse(args).id)
    if (item.kind !== 'briefing') throw new Error('Expected briefing.')
    return briefingPreview(store, item)
  }
  if (name === 'woo_patrol_status') return patrol.status()
  if (name === 'woo_patrol_history') return patrol.history()
  if (name === 'woo_patrol_run') return patrol.requestCheck()
  if (name === 'woo_observe') {
    const data = observe.parse(args)
    return store.create(
      WooPlanCreate.parse({
        ...data,
        kind: 'follow_up',
        operationKey: data.threadId,
        timeZone: 'UTC',
        notifyPolicy: 'silent'
      }),
      'patrol',
      null
    )
  }
  const { id, revision } = WooPlanRevision.parse(
    name === 'woo_track_progress' ? WooPlanRevision.strip().parse(args) : args
  )
  const item = store.get(id)
  if (
    item.kind !== 'follow_up' ||
    !['active', 'waiting'].includes(item.status) ||
    item.revision !== revision ||
    (item.snoozedUntil ?? 0) > now
  )
    throw new Error('Follow-up unavailable or stale.')
  if (item.sourceMessageId && getWooWorkReplacement(store.db, item.sourceMessageId))
    throw new Error('Goal replaced.')
  if (item.dispatchId) {
    const receipt = readWooDispatchReceipt(store.db, item.dispatchId)
    if (!receipt || receipt.supersededByRequestId || receipt.handoffStatus === 'cancelled')
      throw new Error('Dispatch retired.')
  }
  if (role === 'report') {
    const row = store.db
      .prepare(
        "SELECT request_message_id,source_thread_id FROM woo_turns WHERE response_message_id=? AND state='running'"
      )
      .get(turnId)
    if (!item.sourceMessageId || row?.request_message_id !== item.sourceMessageId || !item.threadId)
      throw new Error('Unrelated report.')
    if (
      row.source_thread_id !== item.threadId &&
      !store.db
        .prepare(
          'SELECT 1 FROM woo_private_sessions WHERE thread_id=? AND recipient_agent_id=? AND project_id=?'
        )
        .get(row.source_thread_id!, item.agentId, item.projectId)
    )
      throw new Error('Unrelated thread.')
  }
  if (name === 'woo_track_progress') {
    const data = progress.parse(args)
    if (data.completionMessageId) {
      const thread =
        item.projectId && item.threadId
          ? readWooThreadEvidence(store.db, {
              projectId: item.projectId,
              threadId: item.threadId,
              limit: 1
            })
          : null
      const evidence = thread?.messages[0]
      if (
        !thread ||
        thread.archived ||
        !evidence ||
        evidence.messageId !== data.completionMessageId ||
        evidence.senderType !== 'agent' ||
        !item.agentId ||
        evidence.senderAgentId !== item.agentId ||
        evidence.createdAt <
          Number(
            store.db
              .prepare(
                "SELECT at FROM woo_plan_events WHERE plan_id=? AND action IN ('created','updated') ORDER BY revision DESC LIMIT 1"
              )
              .get(id)?.at ?? item.updatedAt
          ) ||
        !data.completionQuote ||
        !evidence.text.includes(data.completionQuote)
      )
        throw new Error(
          'Quote the latest verified result from the assigned agent, or keep the follow-up open.'
        )
      store.change(id, revision, 'completed', (plan) => {
        plan.status = 'completed'
        plan.lastProgress = data.progress
        plan.lastCheckAt = now
        return JSON.stringify({ messageId: data.completionMessageId, progress: data.progress })
      })
      return { id, status: 'completed' }
    }
    if (data.completionQuote) throw new Error('Missing completionMessageId.')
    if (data.nextCheckAt < now + 60000) throw new Error('Choose a future review time.')
    const result = store.change(id, revision, 'progress', (plan) => {
      plan.lastProgress = data.progress
      plan.lastCheckAt = now
      plan.snoozedUntil = null
      plan.nextCheckAt =
        item.dueAt && item.dueAt > now ? Math.min(item.dueAt, data.nextCheckAt) : data.nextCheckAt
      plan.status = 'active'
      return data.progress
    })
    return { id, revision: result.revision }
  }
  const { projectId, threadId, agentId, sourceMessageId } = item
  const due = item.snoozedUntil ?? item.nextCheckAt
  if (
    role !== 'patrol' ||
    !privateService ||
    !sourceMessageId ||
    item.source !== 'owner' ||
    !projectId ||
    !threadId ||
    !agentId ||
    due === null ||
    due > now ||
    item.notifyPolicy === 'silent' ||
    (item.lastInquiryAt !== null && now - item.lastInquiryAt < 86400000)
  )
    throw new Error('Only due, owner-linked checks are eligible, at most once a day.')
  const target = getWooDispatchTarget(store.db, { projectId, threadId, agentId })
  if (!target?.eligible) throw new Error('Recipient or local task unavailable.')
  const exchange = privateService.ask({
    originKey: sourceMessageId,
    requestMessageId: sourceMessageId,
    projectId,
    recipientAgentId: agentId,
    sourceThreadIds: [threadId],
    idempotencyKey: 'follow-up/' + id + '/' + revision,
    content:
      'Please privately summarize verified progress and blockers in the linked task. Do not change anything or contact anyone.'
  })
  store.change(id, revision, 'inquiry', (plan) => {
    plan.lastInquiryAt = now
    plan.status = 'waiting'
    plan.snoozedUntil = null
    plan.nextCheckAt = now + 86400000
    return exchange.id
  })
  return { exchangeId: exchange.id, status: 'waiting' }
}

export function linkedReportPlans(
  db: import('node:sqlite').DatabaseSync,
  request: string,
  thread: string | null
) {
  return db
    .prepare(`SELECT id,revision,json_extract(data,'$.title') AS title,json_extract(data,'$.notifyPolicy') AS notifyPolicy
  FROM woo_plans WHERE kind='follow_up' AND status IN ('active','waiting') AND json_extract(data,'$.sourceMessageId')=?
  AND (json_extract(data,'$.threadId')=? OR EXISTS(SELECT 1 FROM woo_private_sessions s WHERE s.thread_id=? AND s.recipient_agent_id=json_extract(data,'$.agentId') AND s.project_id=json_extract(data,'$.projectId'))) LIMIT 20`)
    .all(request, thread, thread)
}
