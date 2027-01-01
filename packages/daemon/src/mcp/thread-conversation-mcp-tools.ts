import { createHash } from 'node:crypto'
import type { Agent, WorkingAgentItem } from '@cowoo/shared'
import { z } from 'zod'
import { withTransaction, type MessageRow } from '../db/row-mappers.js'
import { insertAgentPublication } from '../chat/messages/agent-publication.js'
import { queueTelegramExplicitReply } from '../connectors/telegram/telegram-completion-queue.js'
import { createAgentThread } from './create-thread-mcp-tool.js'
import { COWOO_MCP_TOOL_NAMES, PublicationTextSchema } from './cowoo-mcp-contract.js'
import { isProjectManager } from './cowoo-mcp-caller.js'
import type {
  CowooMcpCallerContext,
  CowooMcpExecutorDeps,
  CowooMcpToolResult
} from './cowoo-mcp-tool-executor.js'

export const CurrentThreadMessagesInput = z.strictObject({ before: z.string().max(128).optional() })
export const ThreadMessagesInput = CurrentThreadMessagesInput.extend({
  thread_id: z.string().min(1).max(200)
})
export const PublishMessageInput = z.strictObject({
  text: PublicationTextSchema,
  reply_to: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Public message ID in the destination thread. Defaults to the original group task. To send a final update to Telegram, explicitly reply to the originating Telegram user message. A reply alone never wakes anyone.'
    ),
  thread_id: ThreadMessagesInput.shape.thread_id
    .optional()
    .describe('Destination task thread ID in the current project. Omit to publish here.'),
  wait_for_human: z
    .boolean()
    .optional()
    .describe(
      'Set to true only when asking the user a question or waiting for human input during an active internal discussion. Pauses the discussion heartbeat until the user replies or discussion work resumes.'
    )
})

export async function executeThreadConversationTool(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  tool: string,
  args: unknown,
  invocationId?: string
): Promise<CowooMcpToolResult | undefined> {
  const names = COWOO_MCP_TOOL_NAMES
  if (
    tool !== names.sendMessage &&
    tool !== names.createThread &&
    tool !== names.readThreadMessages &&
    tool !== names.readCurrentThreadMessages
  )
    return

  const crossThread = tool === names.readThreadMessages
  if (crossThread && !isProjectManager(deps.db, caller))
    throw new Error('Only the current project Lead can read other threads.')

  const input = crossThread ? ThreadMessagesInput.parse(args) : undefined
  const threadId = input?.thread_id ?? caller.threadId
  const findThread = deps.db.prepare(
    'SELECT direct_agent_id, status, archived_at, hidden FROM threads WHERE id = ? AND project_id = ?'
  )
  const thread = findThread.get(threadId, caller.projectId) as
    | { direct_agent_id: string | null; hidden: number; status: string; archived_at: number | null }
    | undefined
  if (
    !thread ||
    (crossThread && (thread.direct_agent_id || thread.hidden)) ||
    (thread.direct_agent_id && thread.direct_agent_id !== caller.agentId)
  ) {
    throw new Error('Thread is unavailable to this agent.')
  }
  if (
    (tool === names.sendMessage || tool === names.createThread) &&
    (thread.status === 'archived' || thread.archived_at != null)
  ) {
    throw new Error('Thread is archived.')
  }

  const active = deps.db
    .prepare(`SELECT created_at FROM messages WHERE id = ? AND thread_id = ?
    AND sender_agent_id = ? AND turn_anchor = 1 AND status = 'streaming'`)
    .get(caller.sourceMessageId, caller.threadId, caller.agentId) as
    | { created_at: number }
    | undefined
  if (!active || deps.canUseTurnConversation?.(caller) === false) {
    throw new Error('This tool requires an active agent turn.')
  }

  let result: object
  if (tool === names.createThread) {
    result = await createAgentThread(deps, caller, args, invocationId)
  } else if (tool === names.sendMessage) {
    const publication = PublishMessageInput.parse(args)
    const destinationId = publication.thread_id ?? caller.threadId
    if (destinationId !== caller.threadId) {
      const destination = findThread.get(destinationId, caller.projectId)
      if (thread.hidden || !destination || destination.direct_agent_id || destination.hidden) {
        throw new Error('Destination task thread is unavailable to this agent.')
      }
      if (destination.status === 'archived' || destination.archived_at != null) {
        throw new Error('Destination thread is archived.')
      }
    }
    result = publishMessage(
      deps,
      caller,
      destinationId,
      publication.text,
      destinationId === caller.threadId && Boolean(thread.direct_agent_id || thread.hidden),
      Math.max(Date.now(), active.created_at),
      {
        replyToMessageId:
          publication.reply_to ??
          (destinationId === caller.threadId && !thread.direct_agent_id && !thread.hidden
            ? deps.getActiveTurnTrigger?.(caller)
            : undefined),
        explicitReply: publication.reply_to !== undefined,
        invocationId,
        waitForHuman: Boolean(publication.wait_for_human)
      }
    )
    deps.onTurnAction?.(caller, 'send_message')
  } else {
    const before = crossThread ? input?.before : CurrentThreadMessagesInput.parse(args).before
    const working = crossThread ? [] : (deps.listWorkingAgents?.(caller) ?? [])
    result = readTranscript(deps.db, threadId, before, working)
  }

  return { content: [{ type: 'text', text: JSON.stringify(result) }] }
}

function readTranscript(
  db: CowooMcpExecutorDeps['db'],
  threadId: string,
  before: string | undefined,
  working: readonly WorkingAgentItem[]
) {
  const scope = createHash('sha256').update(threadId).digest('base64url').slice(0, 16)
  const cursor = before?.match(/^([\w-]{16}):(\d+):(\d+)$/)
  if (before !== undefined && cursor?.[1] !== scope)
    throw new Error('Invalid thread history cursor.')

  const rows = db
    .prepare(`SELECT m.id, m.reply_to_message_id, m.sender_type, m.sender_agent_id, m.created_at, m.content, m.attachments_json,
    m.rowid AS sequence, a.name AS sender_name FROM messages m
    LEFT JOIN agents a ON a.id = m.sender_agent_id
    WHERE m.thread_id = ? AND (m.created_at, m.rowid) < (?, ?) AND m.turn_anchor = 0
      AND (m.sender_type = 'user' OR (m.sender_type = 'agent' AND m.status = 'done' AND trim(m.content) <> ''))
    ORDER BY m.created_at DESC, m.rowid DESC LIMIT 9`)
    .all(
      threadId,
      cursor ? Number(cursor[2]) : Number.MAX_SAFE_INTEGER,
      cursor ? Number(cursor[3]) : Number.MAX_SAFE_INTEGER
    ) as unknown as (MessageRow & { sequence: number; sender_name: string | null })[]
  const page = rows.slice(0, 8)
  const oldest = page.at(-1)
  const messages = page.toReversed().map((row) => ({
    kind: 'message' as const,
    message_id: row.id,
    ...(row.reply_to_message_id && { reply_to: row.reply_to_message_id }),
    sender_type: row.sender_type,
    sender_agent_id: row.sender_agent_id,
    sender_name: row.sender_name,
    created_at: row.created_at,
    text: row.content,
    ...(row.attachments_json &&
      row.attachments_json !== '[]' && {
        attachments: (JSON.parse(row.attachments_json) as { name: string }[]).map(
          ({ name }) => name
        )
      })
  }))
  const visibleIds = new Set(messages.map(({ message_id }) => message_id))

  return {
    messages: [
      ...messages.flatMap((message) => [
        message,
        ...working.filter((item) => item.trigger_message_id === message.message_id)
      ]),
      ...(before === undefined
        ? working.filter((item) => !visibleIds.has(item.trigger_message_id))
        : [])
    ],
    next_before:
      rows.length > 8 && oldest ? `${scope}:${oldest.created_at}:${oldest.sequence}` : null
  }
}

function publishMessage(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  threadId: string,
  text: string,
  direct: boolean,
  now: number,
  {
    replyToMessageId,
    explicitReply,
    invocationId,
    waitForHuman
  }: {
    replyToMessageId?: string
    explicitReply: boolean
    invocationId?: string
    waitForHuman: boolean
  }
) {
  const { db } = deps
  const standalone = threadId !== caller.threadId
  // Standalone publications have no local turn anchor, so scope their retry key to the source turn.
  const standaloneCallId = invocationId
    ? JSON.stringify([caller.sourceMessageId, invocationId])
    : undefined
  const publication = withTransaction(db, () => {
    if (invocationId && standaloneCallId) {
      const previous = db
        .prepare(`SELECT id FROM messages WHERE (turn_id = ? AND publication_call_id = ?)
          OR (turn_id IS NULL AND publication_call_id = ?)`)
        .get(caller.sourceMessageId, invocationId, standaloneCallId) as { id: string } | undefined
      if (previous) return { messageId: previous.id }
    }

    // A model can repeat a successful tool call with a fresh invocation ID.
    if (!standalone) {
      const last = db
        .prepare(`SELECT id, turn_id, sender_agent_id, reply_to_message_id, content
        FROM messages WHERE thread_id = ? AND turn_anchor = 0
        ORDER BY created_at DESC, rowid DESC LIMIT 1`)
        .get(threadId)
      if (
        last?.turn_id === caller.sourceMessageId &&
        last.sender_agent_id === caller.agentId &&
        last.reply_to_message_id === (replyToMessageId ?? null) &&
        last.content === text
      ) {
        return { messageId: String(last.id) }
      }
    }

    const roster = db
      .prepare(`SELECT id, name FROM agents WHERE archived_at IS NULL AND
        (project_id = ? OR id IN (SELECT agent_id FROM project_global_agents WHERE project_id = ?))`)
      .all(caller.projectId, caller.projectId) as Pick<Agent, 'id' | 'name'>[]
    const { message, delivery } = insertAgentPublication(
      db,
      {
        threadId,
        turnId: caller.sourceMessageId,
        agentId: caller.agentId,
        text,
        direct,
        now,
        standalone,
        replyToMessageId,
        invocationId: standalone ? standaloneCallId : invocationId
      },
      roster
    )
    if (explicitReply && replyToMessageId && !standalone && !waitForHuman && !delivery)
      queueTelegramExplicitReply(db, threadId, replyToMessageId, message.id)
    return { messageId: message.id, message, delivery }
  })

  if (publication.message) deps.onMessagePublished?.(publication.message)
  if (publication.delivery) {
    deps.onHandoffQueued?.(publication.delivery)
    deps.onPublicDeliveriesCommitted?.(threadId)
  }
  if (!direct && !standalone && publication.message && waitForHuman && !publication.delivery) {
    deps.onAgentPublicMessage?.(threadId, true)
  }
  return publicationResult(db, publication.messageId)
}

function publicationResult(db: CowooMcpExecutorDeps['db'], messageId: string) {
  return {
    message_id: messageId,
    deliveries: db
      .prepare(
        'SELECT id, to_agent_id AS agent_id, status FROM handoff_events WHERE source_message_id = ? ORDER BY rowid'
      )
      .all(messageId) as { id: string; agent_id: string; status: string }[]
  }
}
