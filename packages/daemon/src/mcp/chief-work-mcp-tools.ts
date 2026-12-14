import { randomUUID } from 'node:crypto'
import {
  CreateManagedAgentInputSchema,
  parseSessionRefKey,
  parseThreadLink,
  type Message,
  type ChiefReport
} from '@cowoo/shared'
import { z } from 'zod'
import {
  getChiefDispatchTarget,
  readChiefThreadEvidence,
  resolveChiefWorkReference,
  searchChiefWork
} from '../chief/chief-work.js'
import { getChiefWorkUpperBound, readChiefWorkChanges } from '../chief/chief-work-changes.js'
import {
  dispatchChiefWork,
  getChiefDispatchForReply,
  readChiefDispatchReceipt,
  retryChiefGroupDispatch,
  type ChiefWorkDispatchDeps
} from '../chief/chief-work-dispatch.js'
import {
  createChiefWorkProject,
  createChiefWorkThread,
  ensureChiefWorkTeam,
  type ChiefWorkProvisioningDeps
} from '../chief/chief-work-provisioning.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from './cowoo-mcp-tool-executor.js'
import { getChiefWorkReplacement } from '../chief/chief-work-goals.js'
import { isChiefCaller } from '../chief/chief-identity.js'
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
  chief_search_work: z.strictObject({
    query: z.string().max(240).default(''),
    projectId: id.optional(),
    includeArchived: z.boolean().optional(),
    includeDirect: z
      .boolean()
      .optional()
      .describe('Include metadata for owner direct chats matching by title.'),
    limit
  }),
  chief_read_thread: z.strictObject({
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
  chief_inspect_destination: target,
  chief_work_upper_bound: z.strictObject({}),
  chief_read_work_changes: z.strictObject({
    after: sequence,
    through: sequence,
    projectId: id.optional(),
    limit
  }),
  chief_dispatch_work: target.extend({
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
        'For an owner redirect, identify the previous Chief dispatch being replaced. This retires the previous request and all its pending dispatches.'
      ),
    operationKey
  }),
  chief_retry_group_sync: z.strictObject({ messageId: id }),
  chief_read_dispatch_receipt: z.strictObject({ messageId: id }),
  chief_create_work_thread: z.strictObject({
    projectId: id,
    title: z.string().trim().min(1).max(120),
    operationKey
  }),
  chief_create_work_project: z.strictObject({
    name: z.string().trim().min(1).max(80),
    operationKey,
    resumeRequestId: id
      .optional()
      .describe(
        'The original requestId from a blocked creation receipt. Use only when the owner asks to resume after fixing access or settings.'
      )
  }),
  chief_ensure_work_team: z.strictObject({
    projectId: id,
    roles: z.array(CreateManagedAgentInputSchema).min(1).max(12),
    operationKey
  })
}

const descriptions: Record<keyof typeof inputs, string> = {
  chief_search_work:
    'Find candidate Cowoo projects and public task threads by name or evidence. Inspect a candidate before acting.',
  chief_read_thread:
    'Read the public evidence in an exact Cowoo thread. Provide messageId for a specific source.',
  chief_inspect_destination:
    'Verify an exact task thread, recipient, audience and workspace. Pass the returned revision to dispatch.',
  chief_work_upper_bound: 'Freeze the upper sequence for a bounded work change read.',
  chief_read_work_changes:
    'Read stable work changes through a frozen upper sequence. Direct chats include activity metadata only.',
  chief_dispatch_work:
    'Publish in the verified original local task thread and queue its recipient. Select groupBindingId for group synchronization. Use only text appropriate for all of that thread’s audience. Set supersedesMessageId when replacing the goal of a previous owner request. Preserve operationKey on retries.',
  chief_retry_group_sync:
    'Retry only a pending or definitively failed group delivery with the original approved text and destination.',
  chief_read_dispatch_receipt:
    'Check the persisted local publication, relay and associated replies for a Chief dispatch.',
  chief_create_work_thread:
    'Create a task thread only when the current user assignment needs one and no existing thread fits.',
  chief_create_work_project:
    'Create a project with a directory under the configured default root and its built-in manager only when no existing project fits. If blocked, explain the reason and recovery to the owner. On the owner’s request, retry with the original name, operationKey and resumeRequestId.',
  chief_ensure_work_team:
    'Reuse active roles with the requested names and create missing roles needed for the current assignment.'
}

const listChiefWorkTools = () =>
  (Object.keys(inputs) as (keyof typeof inputs)[]).map((name) => ({
    name,
    description: descriptions[name],
    inputSchema: z.toJSONSchema(inputs[name], { io: 'input' })
  }))

interface ChiefWorkMcpDeps extends ChiefWorkDispatchDeps, ChiefWorkProvisioningDeps {
  readonly isActive: (caller: CowooMcpCallerContext) => boolean
  readonly enqueueReport: (report: ChiefReport, agentId: string) => boolean
}

export function createChiefWorkMcpTools(deps: ChiefWorkMcpDeps) {
  const { db } = deps
  async function execute(caller: CowooMcpCallerContext, name: string, args: unknown) {
    switch (name) {
      case 'chief_search_work':
        return searchChiefWork(db, inputs.chief_search_work.parse(args))
      case 'chief_read_thread': {
        const { link, ...options } = inputs.chief_read_thread.parse(args)
        return readChiefThreadEvidence(db, { ...resolveChiefWorkReference(db, link), ...options })
      }
      case 'chief_inspect_destination': {
        const { link, agentId } = inputs.chief_inspect_destination.parse(args)
        const result = getChiefDispatchTarget(db, {
          ...resolveChiefWorkReference(db, link),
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
      case 'chief_work_upper_bound':
        inputs.chief_work_upper_bound.parse(args)
        return { through: getChiefWorkUpperBound(db) }
      case 'chief_read_work_changes':
        return readChiefWorkChanges(db, inputs.chief_read_work_changes.parse(args))
      case 'chief_read_dispatch_receipt':
        return readChiefDispatchReceipt(
          db,
          inputs.chief_read_dispatch_receipt.parse(args).messageId
        )
    }

    const turn = db
      .prepare(`SELECT request_message_id AS id FROM chief_turns WHERE response_message_id = ?
      AND state = 'running' AND source_message_id IS NULL`)
      .get(caller.sourceMessageId) as { id: string } | undefined
    if (!turn) throw new Error('Work mutations require an active Chief user request.')
    const context = {
      requestId: turn.id,
      turnId: caller.sourceMessageId,
      isActive: () => deps.isActive(caller) && !getChiefWorkReplacement(db, turn.id)
    }
    switch (name) {
      case 'chief_retry_group_sync':
        return retryChiefGroupDispatch(
          deps,
          inputs.chief_retry_group_sync.parse(args).messageId,
          context.isActive
        )
      case 'chief_dispatch_work': {
        const { link, ...options } = inputs.chief_dispatch_work.parse(args)
        return dispatchChiefWork(deps, context, {
          ...resolveChiefWorkReference(db, link),
          ...options
        })
      }
      case 'chief_create_work_thread':
        if (!context.isActive()) throw new Error('This request is no longer active.')
        return createChiefWorkThread(deps, turn.id, inputs.chief_create_work_thread.parse(args))
      case 'chief_create_work_project':
        return createChiefWorkProject(deps, context, inputs.chief_create_work_project.parse(args))
      case 'chief_ensure_work_team':
        if (!context.isActive()) throw new Error('This request is no longer active.')
        return ensureChiefWorkTeam(deps, turn.id, inputs.chief_ensure_work_team.parse(args))
      default:
        throw new Error('Unknown Chief work tool.')
    }
  }

  return {
    list: listChiefWorkTools,
    async call(
      caller: CowooMcpCallerContext,
      name: string,
      args: unknown
    ): Promise<CowooMcpToolResult> {
      try {
        if (!isChiefCaller(db, caller, deps.isActive(caller)))
          throw new Error('This tool requires an active Chief turn.')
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
      const dispatch = getChiefDispatchForReply(db, message)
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
