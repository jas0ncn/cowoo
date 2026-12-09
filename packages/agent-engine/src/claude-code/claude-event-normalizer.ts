import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { UnifiedAgentEvent } from '@cowoo/shared'
import { claudeTurnUsage } from './claude-turn-usage.js'
export interface ClaudeNormalizerState {
  lastTranscriptId?: string
  streamMessageId?: string
  sawStreamTextDelta: boolean
  seenToolUseIds: Set<string>
  // Usage of the latest top-level model call; result.usage sums every call in the turn.
  lastCallUsage?: Record<string, unknown>
}

export function createClaudeNormalizerState(): ClaudeNormalizerState {
  return {
    sawStreamTextDelta: false,
    seenToolUseIds: new Set<string>()
  }
}

export function normalizeClaudeSdkMessage(
  msg: SDKMessage,
  state: ClaudeNormalizerState
): UnifiedAgentEvent[] {
  const events: UnifiedAgentEvent[] = []
  const raw = msg as Record<string, unknown>

  if (raw['parent_tool_use_id'] != null) return events
  if (raw['type'] === 'assistant' || raw['type'] === 'user') {
    state.lastTranscriptId = typeof raw['uuid'] === 'string' ? raw['uuid'] : undefined
  }

  if (
    raw['type'] === 'system' &&
    raw['subtype'] === 'init' &&
    typeof raw['session_id'] === 'string'
  ) {
    if (typeof raw['model'] === 'string' && raw['model'])
      events.push({ type: 'turn_model', model: raw['model'] })
    events.push({ type: 'session_init', nativeSessionId: raw['session_id'] })
    return events
  }

  if (raw['type'] === 'stream_event' && typeof raw['event'] === 'object' && raw['event'] !== null) {
    const inner = raw['event'] as Record<string, unknown>
    if (inner['type'] === 'message_start') {
      const message = inner['message'] as { id?: string } | undefined
      state.streamMessageId = message?.id
    }
    if (
      inner['type'] === 'content_block_delta' &&
      typeof inner['delta'] === 'object' &&
      inner['delta'] !== null
    ) {
      const delta = inner['delta'] as Record<string, unknown>
      if (
        delta['type'] === 'thinking_delta' &&
        typeof delta['thinking'] === 'string' &&
        delta['thinking'].length > 0
      ) {
        events.push({ type: 'thinking_delta', text: delta['thinking'] })
      } else if (
        delta['type'] === 'text_delta' &&
        typeof delta['text'] === 'string' &&
        delta['text'].length > 0
      ) {
        state.sawStreamTextDelta = true
        events.push({
          type: 'message_delta',
          text: delta['text'],
          ...(state.streamMessageId && { itemId: state.streamMessageId })
        })
      }
    }
    return events
  }

  if (
    raw['type'] === 'assistant' &&
    typeof raw['message'] === 'object' &&
    raw['message'] !== null
  ) {
    const message = raw['message'] as Record<string, unknown>
    // Subagent calls run in their own context window.
    if (typeof message['usage'] === 'object' && message['usage'] !== null) {
      state.lastCallUsage = message['usage'] as Record<string, unknown>
    }
    const content = Array.isArray(message['content'])
      ? (message['content'] as Array<Record<string, unknown>>)
      : []
    for (const block of content) {
      if (
        block['type'] === 'tool_use' &&
        typeof block['id'] === 'string' &&
        typeof block['name'] === 'string'
      ) {
        if (!state.seenToolUseIds.has(block['id'])) {
          state.seenToolUseIds.add(block['id'])
          events.push({
            type: 'tool_start',
            toolCallId: block['id'],
            name: block['name'],
            input: block['input']
          })
        }
      } else if (
        block['type'] === 'text' &&
        typeof block['text'] === 'string' &&
        block['text'].length > 0 &&
        !state.sawStreamTextDelta
      ) {
        events.push({
          type: 'message_delta',
          text: block['text'],
          ...(typeof message['id'] === 'string' && { itemId: message['id'] })
        })
      }
    }
    state.sawStreamTextDelta = false
    return events
  }

  if (raw['type'] === 'user' && typeof raw['message'] === 'object' && raw['message'] !== null) {
    const message = raw['message'] as Record<string, unknown>
    const content = Array.isArray(message['content'])
      ? (message['content'] as Array<Record<string, unknown>>)
      : []
    for (const block of content) {
      if (block['type'] === 'tool_result' && typeof block['tool_use_id'] === 'string') {
        const isError = block['is_error'] === true
        const output =
          typeof block['content'] === 'string'
            ? block['content']
            : Array.isArray(block['content'])
              ? block['content']
                  .map((item) =>
                    typeof item === 'object' && item !== null && 'text' in item
                      ? String((item as { text: unknown }).text)
                      : ''
                  )
                  .filter(Boolean)
                  .join('\n')
              : undefined
        events.push({
          type: 'tool_end',
          toolCallId: block['tool_use_id'],
          status: isError ? 'error' : 'ok',
          output
        })
      }
    }
    return events
  }

  if (raw['type'] === 'result') {
    if (raw['is_error'] !== true && typeof raw['session_id'] === 'string') {
      events.push({ type: 'session_init', nativeSessionId: raw['session_id'] })
    }
    if (raw['is_error'] === true) {
      const errorText =
        typeof raw['result'] === 'string' && raw['result'].trim()
          ? raw['result']
          : Array.isArray(raw['errors'])
            ? raw['errors'].map(String).join('; ') || 'Claude turn failed'
            : 'Claude turn failed'
      events.push({ type: 'error', message: errorText, recoverable: false })
      return events
    }
    const usage =
      state.lastCallUsage ??
      (typeof raw['usage'] === 'object' && raw['usage'] !== null
        ? (raw['usage'] as Record<string, unknown>)
        : undefined)
    events.push({
      type: 'turn_complete',
      ...(state.lastTranscriptId && { nativeTurnId: state.lastTranscriptId }),
      usage: claudeTurnUsage(usage, raw['total_cost_usd'])
    })
  }

  return events
}
