import { CHIEF_THREAD_ID } from '../domain/chief-schema.js'
import type { Message } from '../domain/message-schema.js'
import { createTurnActivity, recordTurnTool } from '../domain/turn-activity.js'
import type { UnifiedAgentEvent } from './unified-agent-event.js'
import { applyUnifiedAgentEventToMessage } from './message-event-reducer.js'

const MAX_STEPS = 60
const MAX_TRACE_BYTES = 128 * 1024

export function applyLiveTurnEvent(message: Message, event: UnifiedAgentEvent): Message {
  const activity = { ...(message.activity ?? createTurnActivity()) }
  if (event.type === 'tool_start') recordTurnTool(activity, event.name, 'running')
  if (event.type === 'tool_end') {
    const tool = message.steps.findLast(
      (step) => step.kind === 'tool' && step.toolCallId === event.toolCallId
    )
    if (tool?.kind === 'tool') recordTurnTool(activity, tool.name, event.status)
  }

  const updated = applyUnifiedAgentEventToMessage(message, event)
  let remaining = MAX_TRACE_BYTES
  const steps = updated.steps
    .slice(-MAX_STEPS)
    .toReversed()
    .filter((step) => {
      remaining -= JSON.stringify(step).length * 3
      return remaining >= 0
    })
    .toReversed()

  const visibleText = message.threadId === CHIEF_THREAD_ID && !message.turnAnchor
  return {
    ...updated,
    activity,
    steps,
    content: visibleText || updated.status === 'error' ? updated.content : ''
  }
}
