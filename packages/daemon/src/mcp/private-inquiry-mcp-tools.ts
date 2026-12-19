import { z } from 'zod'
import type { PrivateInquiryService } from '../woo/private-inquiry-service.js'
import { getWooDispatchTarget } from '../woo/woo-work.js'
import { deriveCoordinationId, PrivateInquiryError } from '../woo/private-inquiry-store.js'
import type { CowooMcpToolDefinition } from './cowoo-mcp-tool-catalog.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from './cowoo-mcp-tool-executor.js'

const id = z.string().min(1).max(200)

const wooInputs = {
  woo_ask_private: z.strictObject({
    projectId: id,
    recipientAgentId: id,
    question: z.string().trim().min(1).max(4000),
    sourceThreadIds: z.array(id).max(8).default([]),
    reason: z.string().trim().max(300).optional(),
    coordinationId: id.optional(),
    operationKey: id
  }),
  woo_mark_confidential: z.strictObject({}),
  woo_read_private_record: z.strictObject({ coordinationId: id }),
  woo_cancel_private: z.strictObject({ coordinationId: id }),
  woo_retry_private: z.strictObject({ exchangeId: id })
}

const wooDescriptions: Record<keyof typeof wooInputs, string> = {
  woo_ask_private:
    'Exception path only. Prefer asking the executor in the original public thread. Use this when the audience of the thread must be narrowed (customer group, unknown audience) and the question itself is safe to send. Never use it for matters the user asked to keep confidential. Asks one project member a scoped question in an isolated private session; the answer returns later as an internal report. Reuse coordinationId to follow up; a different matter starts a new coordination.',
  woo_mark_confidential:
    'Call when the user asks to keep the current matter confidential. Afterwards no one else may be asked about it; confirm with the user only.',
  woo_read_private_record: 'Read the chronological private inquiry record for a coordination.',
  woo_cancel_private:
    'Cancel a coordination (user cancelled or redirected the matter). Pending and late answers will not trigger action.',
  woo_retry_private: 'Retry a failed private inquiry exchange without duplicating the question.'
}

const recipientInputs = {
  reply_to_woo: z.strictObject({ text: z.string().trim().min(1).max(8000) }),
  read_source_thread: z.strictObject({
    threadId: id,
    limit: z.number().int().min(1).max(40).default(20)
  })
}

export const PRIVATE_INQUIRY_RECIPIENT_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: 'reply_to_woo',
    description:
      'Answer the private question from Woo. Delivered only to Woo; never visible in project threads.',
    inputSchema: z.toJSONSchema(recipientInputs.reply_to_woo, { io: 'input' })
  },
  {
    name: 'read_source_thread',
    description:
      'Read recent messages of a project thread Woo allowed for this question (read-only).',
    inputSchema: z.toJSONSchema(recipientInputs.read_source_thread, { io: 'input' })
  }
]

const ok = (value: unknown): CowooMcpToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }]
})
const fail = (error: unknown): CowooMcpToolResult => ({
  isError: true,
  content: [
    {
      type: 'text',
      text:
        error instanceof PrivateInquiryError || error instanceof Error
          ? error.message
          : String(error)
    }
  ]
})

export function createPrivateInquiryMcpTools(service: PrivateInquiryService) {
  const { store } = service
  const db = service.db
  return {
    wooList: (): CowooMcpToolDefinition[] =>
      (Object.keys(wooInputs) as (keyof typeof wooInputs)[]).map((name) => ({
        name,
        description: wooDescriptions[name],
        inputSchema: z.toJSONSchema(wooInputs[name], { io: 'input' })
      })),
    isWooTool: (name: string) => name in wooInputs,
    /** Matter origin: the owner request this Woo turn serves; patrols fall back to the turn itself. */
    wooCall(caller: CowooMcpCallerContext, name: string, args: unknown): CowooMcpToolResult {
      try {
        const turn = db
          .prepare(`SELECT turn.request_message_id AS id, parent.id AS parent_id
            FROM woo_turns turn
            JOIN messages request ON request.id = turn.request_message_id
            LEFT JOIN messages parent ON parent.id = request.reply_to_message_id
              AND parent.thread_id = request.thread_id AND parent.sender_type = 'user'
            WHERE turn.response_message_id = ?`)
          .get(caller.sourceMessageId) as { id: string; parent_id: string | null } | undefined
        const parent = turn?.parent_id
        const existingMatter =
          parent &&
          db
            .prepare('SELECT 1 FROM woo_private_coordinations WHERE id = ?')
            .get(deriveCoordinationId(parent))
        const origin = (existingMatter ? parent : turn?.id) ?? caller.sourceMessageId
        switch (name) {
          case 'woo_ask_private': {
            const input = wooInputs.woo_ask_private.parse(args)
            // Ordinary coordination belongs in the original thread; private is for narrowed audiences.
            const open = input.sourceThreadIds.filter(
              (threadId) =>
                getWooDispatchTarget(db, { projectId: input.projectId, threadId })?.eligible
            )
            if (input.sourceThreadIds.length > 0 && open.length === input.sourceThreadIds.length) {
              throw new Error(
                'These threads have a local-only audience. Ask the executor there with cowoo woo dispatch instead of a private inquiry.'
              )
            }
            const exchange = service.ask({
              originKey: origin,
              requestMessageId: turn?.id,
              projectId: input.projectId,
              recipientAgentId: input.recipientAgentId,
              content: input.question,
              sourceThreadIds: input.sourceThreadIds,
              reason: input.reason,
              coordinationId: input.coordinationId,
              idempotencyKey: `${turn?.id ?? origin}:${input.operationKey}`
            })
            return ok({
              exchangeId: exchange.id,
              coordinationId: exchange.coordinationId,
              state: exchange.state,
              reusedSession: exchange.reusedSession ?? true,
              note: 'The answer arrives later as an internal report. End your turn now.'
            })
          }
          case 'woo_mark_confidential':
            wooInputs.woo_mark_confidential.parse(args)
            store.markConfidential(origin)
            return ok({ confidential: true })
          case 'woo_read_private_record':
            return ok(
              store.readRecord(wooInputs.woo_read_private_record.parse(args).coordinationId, 'woo')
            )
          case 'woo_cancel_private':
            service.cancel(wooInputs.woo_cancel_private.parse(args).coordinationId, 'cancelled')
            return ok({ cancelled: true })
          case 'woo_retry_private':
            return ok(service.retry(wooInputs.woo_retry_private.parse(args).exchangeId))
          default:
            throw new Error('Unknown Woo private inquiry tool.')
        }
      } catch (error) {
        return fail(error)
      }
    },
    /** Recipient side; caller identity is authenticated by the per-turn credential. */
    recipientCall(caller: CowooMcpCallerContext, name: string, args: unknown): CowooMcpToolResult {
      try {
        if (name === 'reply_to_woo') {
          const { text } = recipientInputs.reply_to_woo.parse(args)
          return ok(service.reply(caller.threadId, caller.agentId, text))
        }
        if (name === 'read_source_thread') {
          const input = recipientInputs.read_source_thread.parse(args)
          if (!store.canRecipientRead(caller.threadId, caller.agentId, input.threadId)) {
            throw new Error('This thread is not available for this question.')
          }
          const rows = db
            .prepare(`SELECT sender_type AS senderType, sender_agent_id AS senderAgentId, content, created_at AS createdAt
              FROM messages WHERE thread_id = ? AND turn_anchor = 0 AND status = 'done' AND trim(content) <> ''
              ORDER BY created_at DESC, rowid DESC LIMIT ?`)
            .all(input.threadId, input.limit)
          return ok({ messages: rows.toReversed() })
        }
        throw new Error('Unknown private inquiry tool.')
      } catch (error) {
        return fail(error)
      }
    }
  }
}
