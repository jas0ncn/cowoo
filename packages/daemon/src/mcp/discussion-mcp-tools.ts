import { normalizeAgentNameKey } from '@cowoo/shared'
import { z } from 'zod'
import type { Agent, DiscussionMessage, ThreadDiscussion } from '@cowoo/shared'
import {
  closeDiscussionAtomically,
  createOrJoinDiscussion,
  getActiveDiscussion,
  listDiscussionMessages,
  recordPeerMessage
} from '../coordinator/discussions/discussion-store.js'
import { PublicationTextSchema } from './cowoo-mcp-contract.js'
import type { CowooMcpToolDefinition } from './cowoo-mcp-tool-catalog.js'
import type {
  CowooMcpCallerContext,
  CowooMcpExecutorDeps,
  CowooMcpToolResult
} from './cowoo-mcp-tool-executor.js'

export const DISCUSSION_MCP_TOOL_NAMES = {
  startDiscussion: 'start_discussion',
  sendToPeer: 'send_to_peer',
  readDiscussion: 'read_discussion',
  closeDiscussion: 'close_discussion'
} as const

export const StartDiscussionInputSchema = z.strictObject({
  topic: z.string().trim().min(1).max(160),
  participants: z
    .array(z.string().trim().min(1))
    .max(12)
    .optional()
    .describe('Optional initial teammate names to include in the discussion.')
})

export const SendToPeerInputSchema = z.strictObject({
  to_agent: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe('Exact name of the teammate in this project.'),
  message: PublicationTextSchema
})

export const ReadDiscussionInputSchema = z.strictObject({
  before: z.string().max(128).optional(),
  limit: z.number().int().min(1).max(40).default(20)
})

export const CloseDiscussionInputSchema = z.strictObject({
  summary: PublicationTextSchema.describe(
    'Final user-facing conclusion of the discussion. Published once to the thread timeline.'
  )
})

export const DISCUSSION_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: DISCUSSION_MCP_TOOL_NAMES.startDiscussion,
    description:
      'Open an internal multi-agent discussion in this task thread (recommended for 2+ agents, including yourself) to collaborate privately without flooding the public timeline. Idempotent if a discussion is already open.',
    inputSchema: z.toJSONSchema(StartDiscussionInputSchema, { io: 'input' })
  },
  {
    name: DISCUSSION_MCP_TOOL_NAMES.sendToPeer,
    description:
      'Send an asynchronous peer-to-peer message inside the active discussion. Automatically adds the recipient if not yet in the group. Invisible to the public timeline and archived for human review when the discussion closes.',
    inputSchema: z.toJSONSchema(SendToPeerInputSchema, { io: 'input' })
  },
  {
    name: DISCUSSION_MCP_TOOL_NAMES.readDiscussion,
    description:
      'Read recent internal peer messages, participants, and currently working agents for the active discussion in this thread.',
    inputSchema: z.toJSONSchema(ReadDiscussionInputSchema, { io: 'input' })
  },
  {
    name: DISCUSSION_MCP_TOOL_NAMES.closeDiscussion,
    description:
      'Atomically close the active discussion, publish the single final user-facing summary to the public thread timeline, and archive internal peer messages. Any participant may call this when work is complete.',
    inputSchema: z.toJSONSchema(CloseDiscussionInputSchema, { io: 'input' })
  }
]

const discussionToolNameSet = new Set<string>(Object.values(DISCUSSION_MCP_TOOL_NAMES))

export function isDiscussionMcpTool(name: string): boolean {
  return discussionToolNameSet.has(name)
}

function loadProjectRoster(
  db: CowooMcpExecutorDeps['db'],
  projectId: string
): Pick<Agent, 'id' | 'name'>[] {
  return db
    .prepare(
      `SELECT id, name FROM agents WHERE archived_at IS NULL AND
       (project_id = ? OR id IN (SELECT agent_id FROM project_global_agents WHERE project_id = ?))`
    )
    .all(projectId, projectId) as Pick<Agent, 'id' | 'name'>[]
}

function resolveAgentByName(
  roster: readonly Pick<Agent, 'id' | 'name'>[],
  name: string
): Pick<Agent, 'id' | 'name'> | null {
  const exact = roster.find((agent) => agent.name === name)
  if (exact) return exact
  const lower = normalizeAgentNameKey(name)
  const matches = roster.filter((agent) => normalizeAgentNameKey(agent.name) === lower)
  return matches.length === 1 ? matches[0]! : null
}

function formatDiscussionPayload(
  discussion: ThreadDiscussion,
  agentsById: ReadonlyMap<string, string>
) {
  return {
    id: discussion.id,
    topic: discussion.topic,
    status: discussion.status,
    initiator: agentsById.get(discussion.initiatorAgentId) ?? discussion.initiatorAgentId,
    participants: discussion.participants.map((p) => ({
      agent_id: p.agentId,
      name: agentsById.get(p.agentId) ?? p.agentId,
      role: p.role
    })),
    message_count: discussion.messageCount,
    waiting_for_human: discussion.waitingForHuman,
    created_at: discussion.createdAt
  }
}

export function executeDiscussionMcpTool(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  toolName: string,
  args: unknown,
  invocationId?: string
): CowooMcpToolResult {
  const thread = deps.db
    .prepare(
      'SELECT direct_agent_id, status, archived_at, hidden FROM threads WHERE id = ? AND project_id = ?'
    )
    .get(caller.threadId, caller.projectId) as
    | { direct_agent_id: string | null; hidden: number; status: string; archived_at: number | null }
    | undefined

  if (!thread || thread.direct_agent_id || thread.hidden) {
    throw new Error('Discussions are only available in task threads.')
  }
  if (thread.status === 'archived' || thread.archived_at != null) {
    throw new Error('Thread is archived.')
  }

  const activeTurn = deps.db
    .prepare(
      `SELECT created_at FROM messages WHERE id = ? AND thread_id = ?
       AND sender_agent_id = ? AND turn_anchor = 1 AND status = 'streaming'`
    )
    .get(caller.sourceMessageId, caller.threadId, caller.agentId) as
    | { created_at: number }
    | undefined

  if (!activeTurn || deps.canUseTurnConversation?.(caller) === false) {
    throw new Error('This tool requires an active agent turn.')
  }

  const roster = loadProjectRoster(deps.db, caller.projectId)
  const agentsById = new Map(roster.map((agent) => [agent.id, agent.name]))
  const now = Math.max(Date.now(), activeTurn.created_at)

  if (toolName === DISCUSSION_MCP_TOOL_NAMES.startDiscussion) {
    const input = StartDiscussionInputSchema.parse(args)
    const participantAgentIds: string[] = []
    for (const name of input.participants ?? []) {
      const target = resolveAgentByName(roster, name)
      if (!target) {
        throw new Error(`Unknown or archived teammate: "${name}".`)
      }
      if (!participantAgentIds.includes(target.id)) {
        participantAgentIds.push(target.id)
      }
    }
    const anchor = deps.getActiveTurnTrigger?.(caller) ?? null
    const result = createOrJoinDiscussion(deps.db, {
      threadId: caller.threadId,
      initiatorAgentId: caller.agentId,
      initiatorAgentName: agentsById.get(caller.agentId) ?? null,
      topic: input.topic,
      participantAgentIds,
      anchorMessageId: anchor,
      now
    })
    if (result.created) {
      if (result.noticeMessage) deps.onMessagePublished?.(result.noticeMessage)
      deps.onDiscussionStarted?.(result.discussion)
    } else {
      deps.onDiscussionUpdated?.(result.discussion)
    }
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            created: result.created,
            discussion: formatDiscussionPayload(result.discussion, agentsById)
          })
        }
      ]
    }
  }

  const activeDiscussion = getActiveDiscussion(deps.db, caller.threadId)
  if (!activeDiscussion) {
    throw new Error('No active discussion in this thread. Run `cowoo discussion start` first.')
  }

  if (toolName === DISCUSSION_MCP_TOOL_NAMES.sendToPeer) {
    const input = SendToPeerInputSchema.parse(args)
    const target = resolveAgentByName(roster, input.to_agent)
    if (!target) {
      throw new Error(`Unknown or archived teammate: "${input.to_agent}".`)
    }
    if (target.id === caller.agentId) {
      throw new Error('An agent cannot send a peer message to itself.')
    }

    const result = recordPeerMessage(deps.db, {
      discussionId: activeDiscussion.id,
      threadId: caller.threadId,
      fromAgentId: caller.agentId,
      toAgentId: target.id,
      content: input.message,
      invocationId,
      now
    })
    deps.onTurnAction?.(caller, 'send_to_peer')

    if (!result.duplicate) {
      deps.onDiscussionMessageAdded?.(
        caller.threadId,
        activeDiscussion.id,
        result.message as DiscussionMessage
      )
      deps.onDiscussionUpdated?.(result.discussion)
      if (!result.guarded) {
        deps.onDiscussionPeerMessageCommitted?.(caller.threadId)
      }
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: !result.guarded,
            message_id: result.message.id,
            delivery_status: result.message.deliveryStatus,
            ...(result.guardReason ? { reason: result.guardReason } : {}),
            participants: result.discussion.participants.map(
              (p) => agentsById.get(p.agentId) ?? p.agentId
            )
          })
        }
      ]
    }
  }

  if (toolName === DISCUSSION_MCP_TOOL_NAMES.readDiscussion) {
    const input = ReadDiscussionInputSchema.parse(args)
    const page = listDiscussionMessages(deps.db, activeDiscussion.id, {
      before: input.before,
      limit: input.limit
    })
    const working = deps.listWorkingAgents?.(caller) ?? []
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            discussion: formatDiscussionPayload(activeDiscussion, agentsById),
            messages: page.messages.map((msg) => ({
              message_id: msg.id,
              from_agent: agentsById.get(msg.fromAgentId) ?? msg.fromAgentId,
              to_agent: agentsById.get(msg.toAgentId) ?? msg.toAgentId,
              text: msg.content,
              delivery_status: msg.deliveryStatus,
              created_at: msg.createdAt
            })),
            working_agents: working,
            has_more: page.hasMore,
            next_before: page.nextBefore ?? null
          })
        }
      ]
    }
  }

  if (toolName === DISCUSSION_MCP_TOOL_NAMES.closeDiscussion) {
    const input = CloseDiscussionInputSchema.parse(args)
    const result = closeDiscussionAtomically(deps.db, {
      discussionId: activeDiscussion.id,
      threadId: caller.threadId,
      turnId: caller.sourceMessageId,
      agentId: caller.agentId,
      summary: input.summary,
      roster,
      now,
      invocationId
    })
    deps.onTurnAction?.(caller, 'close_discussion')

    if (!result.alreadyClosed) {
      if (result.noticeMessage) deps.onMessagePublished?.(result.noticeMessage)
      if (result.summaryMessage) {
        deps.onMessagePublished?.(result.summaryMessage)
        if (result.delivery) {
          deps.onHandoffQueued?.(result.delivery)
          deps.onPublicDeliveriesCommitted?.(caller.threadId)
        }
      }
      deps.onDiscussionClosed?.(result.discussion)
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            closed: true,
            already_closed: result.alreadyClosed,
            ...(result.summaryMessage ? { summary_message_id: result.summaryMessage.id } : {})
          })
        }
      ]
    }
  }

  throw new Error(`Unsupported discussion tool: ${toolName}`)
}
