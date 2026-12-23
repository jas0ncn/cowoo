import type { Message, MessageStep } from '../domain/message-schema.js'
import type { UnifiedAgentEvent } from './unified-agent-event.js'
import { isCommandTool, toolCommand } from '../domain/tool-command.js'

/** Pure reducer shared by daemon persistence and desktop streaming store so both stay identical. */
export function applyUnifiedAgentEventToMessage(
  message: Message,
  event: UnifiedAgentEvent,
  nowMs: number = Date.now()
): Message {
  switch (event.type) {
    case 'turn_model':
      return { ...message, turnModel: event.model ?? undefined }
    case 'message_delta': {
      const last = message.steps.at(-1)
      const continuing = last?.kind === 'text' && last.itemId === event.itemId
      const text = continuing ? last.text + event.text : event.text
      const step = { kind: 'text' as const, text, ...(event.itemId && { itemId: event.itemId }) }
      const steps = continuing ? [...message.steps.slice(0, -1), step] : [...message.steps, step]
      return { ...message, content: text, steps }
    }

    case 'thinking_delta': {
      const steps: MessageStep[] = [...message.steps]
      const last = steps.at(-1)
      if (last && last.kind === 'thinking') {
        steps[steps.length - 1] = { ...last, text: last.text + event.text }
      } else {
        steps.push({ kind: 'thinking', text: event.text, timestamp: nowMs })
      }
      return { ...message, steps }
    }

    case 'tool_start':
      return {
        ...message,
        steps: [
          ...message.steps,
          {
            kind: 'tool',
            toolCallId: event.toolCallId,
            name: event.name,
            input: event.input,
            status: 'running',
            startedAt: nowMs
          }
        ]
      }

    case 'tool_update':
    case 'tool_end':
      return {
        ...message,
        steps: message.steps.map((step) => {
          if (step.kind !== 'tool' || step.toolCallId !== event.toolCallId) {
            return step
          }
          if (event.type === 'tool_end') {
            return { ...step, status: event.status, output: event.output, finishedAt: nowMs }
          }

          // ACP can send locations alone after supplying the command.
          if (isCommandTool(step.name) && !toolCommand(event.input) && toolCommand(step.input)) {
            return step
          }
          return { ...step, input: event.input }
        })
      }

    case 'turn_complete':
      return {
        ...message,
        status: 'done',
        usage: event.usage ?? message.usage,
        completedAt: nowMs
      }

    case 'error':
      if (event.recoverable) {
        return message
      }
      return {
        ...message,
        status: 'error',
        ...(event.resumeFailure && { resumeFailure: event.resumeFailure, canFork: event.canFork }),
        content: message.content || event.message,
        completedAt: nowMs
      }

    case 'session_title':
    case 'session_init':
    case 'permission_request':
    case 'ask_user_request':
      return message
  }
}
