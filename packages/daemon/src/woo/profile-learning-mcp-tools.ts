import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { CowooMcpToolDefinition } from '../mcp/cowoo-mcp-tool-catalog.js'
import type { CowooMcpToolResult } from '../mcp/cowoo-mcp-tool-executor.js'
import type { ProfileEvidence, ProfileLearningLedger } from './profile-learning-ledger.js'

const id = z.string().min(1).max(200)
const Learn = z.strictObject({
  text: z.string().trim().min(1).max(200).describe('One concise preference line.'),
  strength: z.enum(['explicit', 'inferred']),
  oneOff: z.boolean().describe('True for a request that only applies to the current work.'),
  sensitive: z
    .boolean()
    .describe('True for identity, privacy, authorization or external commitments.'),
  messageIds: z
    .array(id)
    .min(1)
    .max(10)
    .optional()
    .describe('Omit to cite the current owner request. Supply IDs for earlier owner messages.')
})
const Explain = z.strictObject({ preferenceId: id })
const Correct = z.strictObject({ preferenceId: id, text: z.string().trim().min(1).max(200) })

const def = (name: string, description: string, schema: z.ZodType): CowooMcpToolDefinition => ({
  name,
  description,
  inputSchema: z.toJSONSchema(schema, { io: 'input' })
})

export const PROFILE_LEARNING_TOOLS: readonly CowooMcpToolDefinition[] = [
  def(
    'woo_learn_preference',
    'Record a long-term owner preference with the owner messages that support it. Use only for explicit or repeated cross-scene preferences; one-off requests stay in the task. Sensitive items stay private and never enter shared notes.',
    Learn
  ),
  def(
    'woo_list_preferences',
    'List learned preferences with status (never includes deleted text).',
    z.strictObject({})
  ),
  def(
    'woo_explain_preference',
    'Show the source messages and correction time for one preference.',
    Explain
  ),
  def(
    'woo_correct_preference',
    'Replace a preference the owner corrected. The old evidence can no longer regenerate it.',
    Correct
  ),
  def(
    'woo_forget_preference',
    'Delete a preference the owner asked to forget. It will not be re-learned from older material.',
    Explain
  )
]

const text = (value: unknown, isError = false): CowooMcpToolResult => ({
  isError,
  content: [{ type: 'text', text: JSON.stringify(value) }]
})

interface MessageRow {
  id: string
  thread_id: string
  sender_type: string
  created_at: number
  origin_json: string | null
}

/** Evidence is resolved from stored messages: only owner-authored, non-collaborator messages count. */
export function resolveOwnerEvidence(
  db: DatabaseSync,
  messageIds: readonly string[]
): ProfileEvidence[] {
  const query = db.prepare(
    'SELECT id, thread_id, sender_type, created_at, origin_json FROM messages WHERE id = ?'
  )
  return messageIds.map((messageId) => {
    const row = query.get(messageId) as MessageRow | undefined
    const tier = row?.origin_json
      ? (JSON.parse(row.origin_json) as { senderTrustTier?: string }).senderTrustTier
      : undefined
    const owner = row?.sender_type === 'user' && (row.origin_json === null || tier === 'owner')
    return {
      messageRef: messageId,
      author: owner ? ('user' as const) : ('external' as const),
      sceneId: row?.thread_id ?? 'unknown',
      ...(row ? { createdAt: row.created_at } : {})
    }
  })
}

/** Callers must already be authenticated as an active, non-collaborator Woo turn. */
export async function callProfileLearningTool(
  db: DatabaseSync,
  ledger: ProfileLearningLedger,
  name: string,
  args: unknown,
  responseMessageId?: string
): Promise<CowooMcpToolResult | undefined> {
  const woo = { kind: 'woo' } as const
  switch (name) {
    case 'woo_learn_preference': {
      const input = Learn.safeParse(args)
      if (!input.success) return text('Invalid preference.', true)
      const { messageIds: supplied, ...rest } = input.data
      let messageIds = supplied
      if (!messageIds && responseMessageId) {
        const turn = db
          .prepare(
            `SELECT request_message_id FROM woo_turns
           WHERE response_message_id = ? AND state = 'running' AND source_message_id IS NULL`
          )
          .get(responseMessageId)
        if (typeof turn?.request_message_id === 'string') messageIds = [turn.request_message_id]
      }
      if (!messageIds) return text('Missing owner evidence.', true)
      return text(
        await ledger.learn(woo, { ...rest, evidence: resolveOwnerEvidence(db, messageIds) })
      )
    }
    case 'woo_list_preferences':
      return text(await ledger.list(woo))
    case 'woo_explain_preference': {
      const input = Explain.safeParse(args)
      return input.success
        ? text(await ledger.explain(woo, input.data.preferenceId))
        : text('Invalid id.', true)
    }
    case 'woo_correct_preference': {
      const input = Correct.safeParse(args)
      if (!input.success) return text('Invalid correction.', true)
      const result = await ledger.correct(woo, input.data.preferenceId, input.data.text)
      if (result.status === 'corrected') return text(result)
      return text(
        result.status === 'profile_unwritable'
          ? { status: result.status, reason: result.profile.status }
          : { status: result.status },
        true
      )
    }
    case 'woo_forget_preference': {
      const input = Explain.safeParse(args)
      if (!input.success) return text('Invalid id.', true)
      return text({ forgotten: await ledger.forget(woo, input.data.preferenceId) })
    }
    default:
      return undefined
  }
}
