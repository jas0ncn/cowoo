import { overviewWooWork, matchWooAgents } from '../woo/woo-work-queries.js'
import { randomUUID } from 'node:crypto'
import {
  WooWorkOverviewSchema,
  WooAgentMatchSchema,
  WooDispatchListSchema,
  WooDispatchCancelSchema,
  CreateManagedAgentInputSchema,
  parseSessionRefKey,
  parseThreadLink,
  type Message,
  type WooReport
} from '@cowoo/shared'
import { z } from 'zod'
import {
  getWooDispatchTarget,
  readWooThreadEvidence,
  resolveWooWorkReference,
  searchWooWork
} from '../woo/woo-work.js'
import { getWooWorkUpperBound, readWooWorkChanges } from '../woo/woo-work-changes.js'
import { listWooDispatches, cancelWooDispatch } from '../woo/woo-dispatch-control.js'
import {
  dispatchWooWork,
  getWooDispatchForReply,
  readWooDispatchReceipt,
  retryWooGroupDispatch,
  type WooWorkDispatchDeps
} from '../woo/woo-work-dispatch.js'
import {
  createWooWorkProject,
  createWooWorkThread,
  ensureWooWorkTeam,
  type WooWorkProvisioningDeps
} from '../woo/woo-work-provisioning.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from './cowoo-mcp-tool-executor.js'
import { getWooWorkReplacement } from '../woo/woo-work-goals.js'
import { isWooCaller } from '../woo/woo-identity.js'
import { PublicationTextSchema } from './cowoo-mcp-contract.js'

const id = z.string().min(1).max(200)
const threadLink = z
  .string()
  .max(512)
  .refine(
    (value) => parseThreadLink(value) !== null || parseSessionRefKey(value)?.source === 'cowoo',
    'Invalid Cowoo thread reference.'
  )
const target = z.strictObject({ link: threadLink, agentId: id.optional() })
const operationKey = id.describe(
  'Stable operation key within this user request. Reuse it when retrying.'
)
const limit = z.number().int().min(1).max(30).default(10)
const sequence = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

const inputs = {
  woo_work_overview: WooWorkOverviewSchema,
  woo_match_agents: WooAgentMatchSchema,
  woo_list_dispatches: WooDispatchListSchema,
  woo_cancel_dispatch: WooDispatchCancelSchema,
  woo_search_work: z.strictObject({
    query: z.string().max(240).default(''),
    projectId: id.optional(),
    includeArchived: z.boolean().optional(),
    includeDirect: z
      .boolean()
      .optional()
      .describe('Include metadata for owner direct chats matching by title.'),
    limit
  }),
  woo_read_thread: z.strictObject({
    link: threadLink,
    messageId: id.optional(),
    before: z.string().max(128).optional(),
    includeDirect: z
      .boolean()
      .optional()
      .describe(
        'Read an explicitly identified owner direct chat when needed. Keep its contents private.'
      ),
    limit
  }),
  woo_inspect_destination: target,
  woo_work_upper_bound: z.strictObject({}),
  woo_read_work_changes: z.strictObject({
    after: sequence,
    through: sequence,
    projectId: id.optional(),
    limit
  }),
  woo_dispatch_work: target.extend({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    text: PublicationTextSchema,
    replyTo: id.optional(),
    groupBindingId: id
      .optional()
      .describe('The inspected active group binding for a public dispatch.'),
    confidential: z
      .boolean()
      .optional()
      .describe(
        'Required for group dispatch: explicitly set false only when the exact text can be shared with that audience. Confidential requests must stay in private coordination.'
      ),
    supersedesMessageId: id
      .optional()
      .describe(
        'For an owner redirect, identify the previous Woo dispatch being replaced. This retires the previous request and all its pending dispatches.'
      ),
    operationKey
  }),
  woo_retry_group_sync: z.strictObject({ messageId: id }),
  woo_read_dispatch_receipt: z.strictObject({ messageId: id }),
  woo_create_work_thread: z.strictObject({
    projectId: id,
    title: z.string().trim().min(1).max(120),
    operationKey
  }),
  woo_create_work_project: z.strictObject({
    name: z.string().trim().min(1).max(80),
    operationKey,
    resumeRequestId: id
      .optional()
      .describe(
        'The original requestId from a blocked creation receipt. Use only when the owner asks to resume after fixing access or settings.'
      )
  }),
  woo_ensure_work_team: z.strictObject({
    projectId: id,
    roles: z.array(CreateManagedAgentInputSchema).min(1).max(12),
    operationKey
  })
}

const descriptions: Record<keyof typeof inputs, string> = {
  woo_work_overview:
    'Count visible task threads across active projects and list the most recently updated. A paused guard is a relay pause, not a business blocker.',
  woo_match_agents:
    'Rank active project members by name and declared scope keywords. Verify the recipient in the destination project before dispatch.',
  woo_list_dispatches:
    'Find recent Woo publications and their handoff status, group delivery and replies. Follow nextOffset for more.',
  woo_cancel_dispatch:
    'Cancel only the specified unstarted Woo handoff on owner request. Published messages and group deliveries are not retracted.',
  woo_search_work:
    'Find candidate Cowoo projects and public task threads by name or evidence. Inspect a candidate before acting.',
  woo_read_thread:
    'Read the public evidence in an exact Cowoo thread. Provide messageId for a specific source.',
  woo_inspect_destination:
    'Verify an exact task thread, recipient, audience and workspace. Pass the returned revision to dispatch.',
  woo_work_upper_bound: 'Freeze the upper sequence for a bounded work change read.',
  woo_read_work_changes:
    'Read stable work changes through a frozen upper sequence. Direct chats include activity metadata only.',
  woo_dispatch_work:
    'Publish in the verified original local task thread and queue its recipient. Select groupBindingId for group synchronization. Use only text appropriate for all of that thread’s audience. Set supersedesMessageId when replacing the goal of a previous owner request. Preserve operationKey on retries.',
  woo_retry_group_sync:
    'Retry only a pending or definitively failed group delivery with the original approved text and destination.',
  woo_read_dispatch_receipt:
    'Check the persisted local publication, relay and associated replies for a Woo dispatch.',
  woo_create_work_thread:
    'Create a task thread only when the current user assignment needs one and no existing thread fits.',
  woo_create_work_project:
    'Create a project with a directory under the configured default root and its built-in manager only when no existing project fits. If blocked, explain the reason and recovery to the owner. On the owner’s request, retry with the original name, operationKey and resumeRequestId.',
  woo_ensure_work_team:
    'Reuse active roles with the requested names and create missing roles needed for the current assignment.'
}

const listWooWorkTools = () =>
  (Object.keys(inputs) as (keyof typeof inputs)[]).map((name) => ({
    name,
    description: descriptions[name],
    inputSchema: z.toJSONSchema(inputs[name], { io: 'input' })
  }))

interface WooWorkMcpDeps extends WooWorkDispatchDeps, WooWorkProvisioningDeps {
  readonly isActive: (caller: CowooMcpCallerContext) => boolean
  readonly enqueueReport: (report: WooReport, agentId: string) => boolean
}

export function createWooWorkMcpTools(deps: WooWorkMcpDeps) {
  const { db } = deps
  async function execute(caller: CowooMcpCallerContext, name: string, args: unknown) {
    switch (name) {
      case 'woo_work_overview':
        return overviewWooWork(db, inputs.woo_work_overview.parse(args))
      case 'woo_match_agents':
        return matchWooAgents(db, inputs.woo_match_agents.parse(args))
      case 'woo_list_dispatches':
        return listWooDispatches(db, inputs.woo_list_dispatches.parse(args))
      case 'woo_search_work':
        return searchWooWork(db, inputs.woo_search_work.parse(args))
      case 'woo_read_thread': {
        const { link, ...options } = inputs.woo_read_thread.parse(args)
        return readWooThreadEvidence(db, { ...resolveWooWorkReference(db, link), ...options })
      }
      case 'woo_inspect_destination': {
        const { link, agentId } = inputs.woo_inspect_destination.parse(args)
        const result = getWooDispatchTarget(db, {
          ...resolveWooWorkReference(db, link),
          agentId
        })
        const route = result?.audience.groups.find(({ status }) => status === 'active')
        if (!result || !route || !deps.prepareGroup) return result
        const audience = await deps.prepareGroup(route).then(
          (prepared) => prepared.audience,
          () => 'unknown' as const
        )
        return {
          ...result,
          audience: { ...result.audience, kind: audience, activeBindingId: route.bindingId },
          eligible: !result.archived && Boolean(result.recipient) && audience === 'internal'
        }
      }
      case 'woo_work_upper_bound':
        inputs.woo_work_upper_bound.parse(args)
        return { through: getWooWorkUpperBound(db) }
      case 'woo_read_work_changes':
        return readWooWorkChanges(db, inputs.woo_read_work_changes.parse(args))
      case 'woo_read_dispatch_receipt':
        return readWooDispatchReceipt(db, inputs.woo_read_dispatch_receipt.parse(args).messageId)
    }

    const turn = db
      .prepare(`SELECT request_message_id AS id FROM woo_turns WHERE response_message_id = ?
      AND state = 'running' AND source_message_id IS NULL`)
      .get(caller.sourceMessageId) as { id: string } | undefined
    if (!turn) throw new Error('Work mutations require an active Woo user request.')
    const context = {
      requestId: turn.id,
      turnId: caller.sourceMessageId,
      isActive: () => deps.isActive(caller) && !getWooWorkReplacement(db, turn.id)
    }
    switch (name) {
      case 'woo_cancel_dispatch':
        if (!context.isActive()) throw new Error('This request is no longer active.')
        return cancelWooDispatch(deps, inputs.woo_cancel_dispatch.parse(args).messageId)
      case 'woo_retry_group_sync':
        return retryWooGroupDispatch(
          deps,
          inputs.woo_retry_group_sync.parse(args).messageId,
          context.isActive
        )
      case 'woo_dispatch_work': {
        const { link, ...options } = inputs.woo_dispatch_work.parse(args)
        return dispatchWooWork(deps, context, {
          ...resolveWooWorkReference(db, link),
          ...options
        })
      }
      case 'woo_create_work_thread':
        if (!context.isActive()) throw new Error('This request is no longer active.')
        return createWooWorkThread(deps, turn.id, inputs.woo_create_work_thread.parse(args))
      case 'woo_create_work_project':
        return createWooWorkProject(deps, context, inputs.woo_create_work_project.parse(args))
      case 'woo_ensure_work_team':
        if (!context.isActive()) throw new Error('This request is no longer active.')
        return ensureWooWorkTeam(deps, turn.id, inputs.woo_ensure_work_team.parse(args))
      default:
        throw new Error('Unknown Woo work tool.')
    }
  }

  return {
    list: listWooWorkTools,
    async call(
      caller: CowooMcpCallerContext,
      name: string,
      args: unknown
    ): Promise<CowooMcpToolResult> {
      try {
        if (!isWooCaller(db, caller, deps.isActive(caller)))
          throw new Error('This tool requires an active Woo turn.')
        return {
          content: [{ type: 'text', text: JSON.stringify(await execute(caller, name, args)) }]
        }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }]
        }
      }
    },
    onProjectPublication(message: Message) {
      const dispatch = getWooDispatchForReply(db, message)
      if (!dispatch) return
      deps.enqueueReport(
        {
          id: randomUUID(),
          requestMessageId: dispatch.requestId,
          sourceThreadId: dispatch.threadId,
          sourceMessageId: message.id
        },
        dispatch.agentId
      )
    }
  }
}
