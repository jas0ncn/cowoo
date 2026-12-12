import { BuiltinEngineKindSchema, type DiffQuoteReference, type Message } from '@cowoo/shared'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'

export function recordPostTurnDistillation(
  deps: ThreadTurnRunnerDeps,
  params: ThreadTurnRequest,
  message: Message
): void {
  if (!deps.distillationCoordinator || params.origin?.nativeGroupBotId) return
  try {
    const triggerRow = params.triggerMessageId
      ? (deps.db
          .prepare(
            'SELECT sender_type, content, diff_refs_json, created_at FROM messages WHERE id = ?'
          )
          .get(params.triggerMessageId) as
          | {
              sender_type: string
              content: string
              diff_refs_json: string | null
              created_at: number
            }
          | undefined)
      : undefined
    const isUserTrigger = triggerRow?.sender_type === 'user'
    let parsedDiffRefs: readonly DiffQuoteReference[] | undefined = params.diffReferences
    if ((!parsedDiffRefs || parsedDiffRefs.length === 0) && triggerRow?.diff_refs_json) {
      try {
        const parsed = JSON.parse(triggerRow.diff_refs_json)
        if (Array.isArray(parsed)) parsedDiffRefs = parsed as DiffQuoteReference[]
      } catch {
        parsedDiffRefs = undefined
      }
    }
    const hasPriorAgentTurn = isUserTrigger
      ? Boolean(
          deps.db
            .prepare(
              "SELECT 1 FROM messages WHERE thread_id = ? AND sender_type = 'agent' AND status = 'done' AND created_at <= ? AND id != ? LIMIT 1"
            )
            .get(params.thread.id, triggerRow.created_at, message.id)
        )
      : false
    deps.distillationCoordinator.recordTurnSignals({
      threadId: params.thread.id,
      agentId: params.agent.id,
      status: message.status,
      diffRefs: isUserTrigger || !params.triggerMessageId ? parsedDiffRefs : undefined,
      userMessageText: isUserTrigger ? triggerRow.content : undefined,
      hasPriorAgentTurn
    })
  } catch {
    // Distillation signal recording is best-effort and must never block turn settlement.
  }
}

export function broadcastTurnFinishedUsage(
  deps: ThreadTurnRunnerDeps,
  agentEngine: string,
  status: Message['status'],
  firstReplyTime: ReturnType<typeof import('@cowoo/shared').usageDuration> | undefined,
  failureKind: 'turn_setup_failed' | 'engine_error' | 'resume_failed'
): void {
  try {
    const engine = BuiltinEngineKindSchema.safeParse(agentEngine)
    deps.broadcast({
      kind: 'usage_event',
      event: {
        name: 'agent_turn_finished',
        engine: engine.success ? engine.data : 'custom',
        outcome: status === 'error' ? 'failure' : status === 'aborted' ? 'cancelled' : 'success',
        ...(firstReplyTime && { first_reply_time: firstReplyTime }),
        ...(status === 'error' && { failure_kind: failureKind })
      }
    })
  } catch {
    // Best-effort usage broadcast; never prevent post-turn status settlement.
  }
}
