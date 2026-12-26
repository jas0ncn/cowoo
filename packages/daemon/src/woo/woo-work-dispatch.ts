import { WOO_AGENT_ID, formatThreadLink, type HandoffEvent, type Message } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { insertAgentPublication } from '../chat/messages/agent-publication.js'
import { getHandoffById } from '../coordinator/handoffs/handoff-dispatcher.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { withTransaction } from '../db/row-mappers.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { fileWorkspace } from '../workspace/thread-workspace.js'
import { stat } from 'node:fs/promises'
import { getWooDispatchTarget } from './woo-work.js'
import { getWooWorkReplacement, supersedeWooWork } from './woo-work-goals.js'
import { wooGroupCard, type prepareWooGroup } from '../connectors/connector-woo-group.js'
import type { WooGroupRoute } from './woo-group-route.js'
import { wooWorkOperation } from './woo-work-operation.js'

export interface WooWorkDispatchDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly paths: CowooPaths
  readonly registerReportSource: (requestId: string, threadId: string, agentId: string) => void
  readonly onMessagePublished: (message: Message) => void
  readonly onHandoffUpdated: (handoff: HandoffEvent) => void
  readonly prepareGroup?: (route: WooGroupRoute) => ReturnType<typeof prepareWooGroup>
  readonly approveGroup?: (
    turnId: string,
    route: WooGroupRoute,
    markdown: string
  ) => Promise<boolean>
  readonly onPublicDeliveriesCommitted: (threadId: string) => void
}

interface DispatchInput {
  projectId: string
  threadId: string
  agentId?: string
  revision: string
  text: string
  replyTo?: string
  supersedesMessageId?: string
  operationKey: string
  groupBindingId?: string
  confidential?: boolean
}

interface GroupDelivery {
  route: WooGroupRoute
  cardJson: string
  speakerIdentity: string
  recipientName: string
  authorization: 'internal' | 'owner'
  status: 'pending' | 'sending' | 'blocked' | 'synced' | 'failed' | 'uncertain'
  externalMessageId?: string
}

export interface DispatchRecord {
  requestId: string
  projectId: string
  threadId: string
  agentId: string
  messageId: string
  handoffId: string
  hadSession: boolean
  group?: GroupDelivery
}

export async function dispatchWooWork(
  deps: WooWorkDispatchDeps,
  context: { requestId: string; turnId: string; isActive: () => boolean },
  input: DispatchInput
) {
  if (input.confidential) throw new Error('Confidential work requires private coordination.')
  const { db, repository, paths } = deps
  const { operationKey, revision, ...detail } = input
  const op = wooWorkOperation<DispatchRecord>(
    db,
    context.requestId,
    'dispatch',
    operationKey,
    detail
  )
  const previous = op.find()?.result
  if (previous) return dispatchReceipt(db, previous)

  const checkTarget = () => {
    const target = getWooDispatchTarget(db, input)
    if (!target || target.archived || !target.recipient)
      throw new Error('Destination or recipient is unavailable.')
    if (target.revision !== revision)
      throw new Error('The destination changed. Inspect it again before publishing.')
    return { ...target, recipient: target.recipient }
  }
  const initial = checkTarget()
  const route = initial.audience.groups.find(({ status }) => status === 'active')
  if (initial.audience.kind !== 'local' && (!route || route.bindingId !== input.groupBindingId))
    throw new Error(
      'Verify the group audience and explicitly select the active binding before publishing.'
    )
  if (route && input.confidential !== false)
    throw new Error('Confirm that the exact text is appropriate for the selected group.')
  if (initial.audience.kind === 'local' && input.groupBindingId)
    throw new Error('The selected group is no longer bound to this thread.')
  const project = repository.getProjectById(input.projectId)
  const thread = repository.getThreadById(input.threadId)
  if (!project || !thread) throw new Error('Destination workspace is unavailable.')
  const { mounts } = await fileWorkspace(paths, project, thread)
  await Promise.all(
    mounts.map(async ({ path }) => {
      if (!(await stat(path)).isDirectory())
        throw new Error('Destination workspace is unavailable.')
    })
  )

  let group: GroupDelivery | undefined
  let prepared: Awaited<ReturnType<typeof prepareWooGroup>> | undefined
  if (route) {
    if (!deps.prepareGroup) throw new Error('The group connector is unavailable.')
    const markdown = `@${initial.recipient.name} ${input.text}`
    const cardJson = wooGroupCard(markdown)
    prepared = await deps.prepareGroup(route)
    checkTarget()
    const speakerIdentity = prepared.speakerIdentity
    if (prepared.audience === 'external') throw new Error('This group has an external audience.')
    let authorization: GroupDelivery['authorization'] = 'internal'
    if (prepared.audience === 'unknown') {
      if (!context.isActive() || !(await deps.approveGroup?.(context.turnId, route, markdown)))
        throw new Error('The Owner did not approve this group and exact message.')
      authorization = 'owner'
      prepared = await deps.prepareGroup(route)
      if (prepared.speakerIdentity !== speakerIdentity)
        throw new Error('The group bot changed after approval.')
      if (prepared.audience === 'external') throw new Error('This group has an external audience.')
    }
    group = {
      route,
      authorization,
      speakerIdentity,
      recipientName: initial.recipient.name,
      cardJson,
      status: 'pending'
    }
  }
  if (!context.isActive()) throw new Error('The Woo turn has ended.')
  const publication = withTransaction(db, () => {
    const existing = op.find()?.result
    if (existing) return { record: existing }
    if (getWooWorkReplacement(db, context.requestId)) {
      throw new Error('This request was superseded.')
    }
    const predecessor = input.supersedesMessageId
      ? findDispatch(db, input.supersedesMessageId)
      : null
    if (input.supersedesMessageId && !predecessor) {
      throw new Error('The dispatch to supersede is unavailable.')
    }
    const target = checkTarget()
    const cancelled = predecessor
      ? supersedeWooWork(db, predecessor.requestId, context.requestId)
      : []
    const { message, delivery } = insertAgentPublication(
      db,
      {
        threadId: target.threadId,
        turnId: context.turnId,
        agentId: WOO_AGENT_ID,
        text: `<mention>@${target.recipient.name}</mention> ${input.text}`,
        standalone: true,
        replyToMessageId: input.replyTo,
        now: Date.now()
      },
      target.roster
    )
    if (delivery?.toAgentId !== target.recipient.id)
      throw new Error('Could not queue the verified recipient.')
    deps.registerReportSource(context.requestId, target.threadId, target.recipient.id)
    const record = op.record({
      requestId: context.requestId,
      projectId: target.projectId,
      threadId: target.threadId,
      agentId: target.recipient.id,
      messageId: message.id,
      handoffId: delivery.id,
      hadSession: target.recipient.hasSession,
      ...(group && { group })
    })
    return { message, delivery, record, cancelled }
  })
  if (publication.message && publication.delivery) {
    deps.onMessagePublished(publication.message)
    deps.onHandoffUpdated(publication.delivery)
    const affectedThreads = new Set([publication.record.threadId])
    for (const item of publication.cancelled) {
      const handoff = getHandoffById(db, item.id)
      if (handoff) deps.onHandoffUpdated(handoff)
      affectedThreads.add(item.threadId)
    }
    for (const threadId of affectedThreads) deps.onPublicDeliveriesCommitted(threadId)
  }
  return prepared && publication.message
    ? deliverWooGroup(deps, publication.record, prepared, context.isActive)
    : dispatchReceipt(db, publication.record)
}

export function dispatchReceipt(db: DatabaseSync, record: DispatchRecord) {
  const { projectId, threadId, handoffId, messageId, agentId } = record
  const handoff = getHandoffById(db, handoffId)
  const replies = db
    .prepare(`SELECT id AS messageId FROM messages
    WHERE thread_id = ? AND sender_agent_id = ? AND reply_to_message_id = ?
      AND turn_anchor = 0 AND status = 'done' ORDER BY created_at, rowid LIMIT 20`)
    .all(threadId, agentId, messageId)
  return {
    requestId: record.requestId,
    projectId,
    threadId,
    handoffId,
    messageId,
    agentId,
    hadSession: record.hadSession,
    link: formatThreadLink(projectId, threadId),
    local: handoff ? 'published' : 'unavailable',
    groupSync: record.group?.status ?? 'not_applicable',
    groupBindingId: record.group?.route.bindingId,
    groupName: record.group?.route.name,
    groupAuthorization: record.group?.authorization,
    externalMessageId: record.group?.externalMessageId,
    handoffStatus: handoff?.status ?? null,
    supersededByRequestId: getWooWorkReplacement(db, record.requestId),
    replies
  }
}

export function findDispatch(db: DatabaseSync, messageId: string): DispatchRecord | null {
  const row = db
    .prepare(`SELECT result_json AS result FROM woo_work_operations
    WHERE kind = 'dispatch' AND json_extract(result_json, '$.messageId') = ?`)
    .get(messageId) as { result: string } | undefined
  return row ? (JSON.parse(row.result) as DispatchRecord) : null
}

export function readWooDispatchReceipt(db: DatabaseSync, messageId: string) {
  const record = findDispatch(db, messageId)
  return record ? dispatchReceipt(db, record) : null
}

async function deliverWooGroup(
  deps: WooWorkDispatchDeps,
  record: DispatchRecord,
  prepared: Awaited<ReturnType<typeof prepareWooGroup>>,
  isActive: () => boolean
) {
  const { db } = deps
  const current = findDispatch(db, record.messageId)
  if (!current?.group || !['pending', 'failed'].includes(current.group.status))
    return dispatchReceipt(db, current ?? record)
  const { group } = current
  const target = getWooDispatchTarget(db, record)
  const route = target?.audience.groups.find(({ status }) => status === 'active')
  const setGroup = (update: GroupDelivery) => {
    db.prepare(`UPDATE woo_work_operations SET result_json = json_set(result_json, '$.group', json(?))
      WHERE kind = 'dispatch' AND json_extract(result_json, '$.messageId') = ?`).run(
      JSON.stringify(update),
      record.messageId
    )
  }
  if (
    !isActive() ||
    getWooWorkReplacement(db, record.requestId) ||
    target?.archived ||
    target?.recipient?.name !== group.recipientName ||
    JSON.stringify(route) !== JSON.stringify(group.route) ||
    prepared.speakerIdentity !== group.speakerIdentity ||
    prepared.audience === 'external' ||
    (prepared.audience !== 'internal' && group.authorization !== 'owner')
  ) {
    setGroup({ ...group, status: 'blocked' })
    return dispatchReceipt(db, findDispatch(db, record.messageId)!)
  }

  setGroup({ ...group, status: 'sending' })
  const result = await prepared.send(record.threadId, record.messageId, group.cardJson)
  setGroup({ ...group, ...result })
  return dispatchReceipt(db, findDispatch(db, record.messageId)!)
}

export async function retryWooGroupDispatch(
  deps: WooWorkDispatchDeps,
  messageId: string,
  isActive: () => boolean
) {
  const record = findDispatch(deps.db, messageId)
  if (!record?.group) throw new Error('This dispatch has no group delivery.')
  if (!['pending', 'failed'].includes(record.group.status)) return dispatchReceipt(deps.db, record)
  if (!deps.prepareGroup || !isActive() || getWooWorkReplacement(deps.db, record.requestId))
    throw new Error('This group delivery is no longer authorized.')
  const live = getWooDispatchTarget(deps.db, record)
  const route = live?.audience.groups.find(({ status }) => status === 'active')
  if (live?.archived || JSON.stringify(route) !== JSON.stringify(record.group.route))
    throw new Error('The authorized group binding changed.')
  const prepared = await deps.prepareGroup(record.group.route)
  return deliverWooGroup(deps, record, prepared, isActive)
}

export function getWooDispatchForReply(db: DatabaseSync, reply: Message) {
  if (reply.senderType !== 'agent' || !reply.senderAgentId || !reply.replyToMessageId) return null
  const dispatch = findDispatch(db, reply.replyToMessageId)
  return dispatch?.agentId === reply.senderAgentId &&
    dispatch.threadId === reply.threadId &&
    !getWooWorkReplacement(db, dispatch.requestId)
    ? dispatch
    : null
}

export function recoverWooWorkDispatches(db: DatabaseSync): void {
  db.exec(`UPDATE woo_work_operations AS op
    SET result_json = json_set(op.result_json, '$.group.status', 'synced',
      '$.group.externalMessageId', remote.external_message_id)
    FROM connector_outbound_messages AS remote
    WHERE op.kind = 'dispatch' AND json_extract(op.result_json, '$.group.status') = 'sending'
    AND remote.cowoo_message_id = json_extract(op.result_json, '$.messageId')`)
  db.exec(`UPDATE woo_work_operations SET result_json = json_set(result_json, '$.group.status', 'uncertain')
    WHERE kind = 'dispatch' AND json_extract(result_json, '$.group.status') = 'sending'`)

  db.exec(`UPDATE handoff_events SET status = 'queued', dispatched_at = NULL
    WHERE status = 'dispatched'
      AND EXISTS (SELECT 1 FROM woo_work_operations op WHERE op.kind = 'dispatch'
        AND json_extract(op.result_json, '$.messageId') = handoff_events.source_message_id
        AND NOT EXISTS (SELECT 1 FROM woo_work_operations redirect
          WHERE redirect.request_id = op.request_id AND redirect.kind = 'supersede'))
      AND NOT EXISTS (SELECT 1 FROM messages WHERE relay_id = handoff_events.id)`)
}
