import type { TokenUsage, UnifiedAgentEvent } from '@cowoo/shared'

const tokenCount = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined

/** Reads `thread/tokenUsage/updated`; `last` is the most recent model call, i.e. current context occupancy. */
export function parseCodexTokenUsage(params: unknown): TokenUsage | null {
  const usage = (params as { tokenUsage?: Record<string, unknown> } | null)?.tokenUsage
  const last = usage?.['last'] as Record<string, unknown> | undefined
  if (!last) return null
  const input = tokenCount(last['inputTokens'])
  const cached = tokenCount(last['cachedInputTokens'])
  const window = tokenCount(usage?.['modelContextWindow'])
  return {
    // Codex input totals include cached tokens; Cowoo stores them separately.
    ...(input !== undefined && { inputTokens: Math.max(0, input - (cached ?? 0)) }),
    ...(cached !== undefined && { cacheReadTokens: cached }),
    ...(tokenCount(last['outputTokens']) !== undefined && {
      outputTokens: tokenCount(last['outputTokens'])
    }),
    ...(tokenCount(last['totalTokens']) !== undefined && {
      contextTokens: tokenCount(last['totalTokens'])
    }),
    ...(window && { contextWindow: window })
  }
}

export function normalizeCodexNotification(method: string, params: unknown): UnifiedAgentEvent[] {
  const record =
    typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {}

  if (
    method === 'thread/name/updated' &&
    typeof record['threadName'] === 'string' &&
    record['threadName'].trim()
  ) {
    return [{ type: 'session_title', title: record['threadName'] }]
  }

  if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
    const delta = typeof record['delta'] === 'string' ? record['delta'] : ''
    return delta ? [{ type: 'thinking_delta', text: delta }] : []
  }

  if (method === 'item/agentMessage/delta') {
    const delta = typeof record['delta'] === 'string' ? record['delta'] : ''
    return delta
      ? [
          {
            type: 'message_delta',
            text: delta,
            ...(typeof record['itemId'] === 'string' && { itemId: record['itemId'] })
          }
        ]
      : []
  }

  if (method === 'item/started' && typeof record['item'] === 'object' && record['item'] !== null) {
    const item = record['item'] as Record<string, unknown>
    const itemType = typeof item['type'] === 'string' ? item['type'] : ''
    const itemId = typeof item['id'] === 'string' ? item['id'] : ''
    if (
      !itemId ||
      itemType === 'agentMessage' ||
      itemType === 'reasoning' ||
      itemType === 'userMessage'
    ) {
      return []
    }
    const name =
      typeof item['tool'] === 'string'
        ? item['tool']
        : itemType === 'commandExecution' || typeof item['command'] === 'string'
          ? 'shell'
          : itemType || 'tool'
    return [
      {
        type: 'tool_start',
        toolCallId: itemId,
        name,
        input:
          itemType === 'commandExecution'
            ? (item['command'] ?? item['arguments'])
            : (item['arguments'] ?? item['command'] ?? item['changes'])
      }
    ]
  }

  if (
    method === 'item/completed' &&
    typeof record['item'] === 'object' &&
    record['item'] !== null
  ) {
    const item = record['item'] as Record<string, unknown>
    const itemType = typeof item['type'] === 'string' ? item['type'] : ''
    const itemId = typeof item['id'] === 'string' ? item['id'] : ''
    if (
      !itemId ||
      itemType === 'agentMessage' ||
      itemType === 'reasoning' ||
      itemType === 'userMessage'
    ) {
      return []
    }
    const error = item['error'] as { message?: unknown } | null | undefined
    const failed =
      item['status'] === 'failed' ||
      item['status'] === 'error' ||
      Boolean(error) ||
      (typeof item['exitCode'] === 'number' && item['exitCode'] !== 0)
    const output =
      typeof item['aggregatedOutput'] === 'string'
        ? item['aggregatedOutput']
        : typeof item['result'] === 'string'
          ? item['result']
          : typeof error?.message === 'string'
            ? error.message
            : undefined
    const updates: UnifiedAgentEvent[] = []
    if (itemType === 'commandExecution' && item['command']) {
      updates.push({ type: 'tool_update', toolCallId: itemId, input: item['command'] })
    }
    return [
      ...updates,
      {
        type: 'tool_end',
        toolCallId: itemId,
        status: failed ? 'error' : 'ok',
        ...(output ? { output } : {})
      }
    ]
  }

  if (method === 'turn/completed') {
    const turn =
      typeof record['turn'] === 'object' && record['turn'] !== null
        ? (record['turn'] as Record<string, unknown>)
        : {}
    if (turn['status'] === 'failed') {
      const errObj = turn['error'] as Record<string, unknown> | undefined
      return [
        {
          type: 'error',
          message:
            typeof errObj?.['message'] === 'string' ? errObj['message'] : 'Codex turn failed',
          recoverable: false
        }
      ]
    }
    return [
      {
        type: 'turn_complete',
        ...(turn['status'] === 'completed' &&
          typeof turn['id'] === 'string' && { nativeTurnId: turn['id'] })
      }
    ]
  }

  if (method === 'error') {
    const errObj = record['error'] as Record<string, unknown> | undefined
    const message =
      typeof errObj?.['message'] === 'string'
        ? errObj['message']
        : typeof record['message'] === 'string'
          ? record['message']
          : 'Codex app-server error'
    return [{ type: 'error', message, recoverable: record['willRetry'] === true }]
  }

  return []
}
