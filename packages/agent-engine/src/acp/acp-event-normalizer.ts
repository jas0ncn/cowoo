import type { TokenUsage, UnifiedAgentEvent } from '@cowoo/shared'

/** Reads the ACP `usage_update` session update (current context `used` / window `size`). */
export function parseAcpUsageUpdate(params: unknown): TokenUsage | null {
  const update = (params as { update?: Record<string, unknown> } | null)?.update
  if (update?.['sessionUpdate'] !== 'usage_update') return null
  const used = update['used']
  const size = update['size']
  if (typeof used !== 'number' || !Number.isInteger(used) || used < 0) return null
  const cost = update['cost'] as { amount?: unknown; currency?: unknown } | null | undefined
  return {
    contextTokens: used,
    ...(typeof size === 'number' && Number.isInteger(size) && size > 0 && { contextWindow: size }),
    ...(cost?.currency === 'USD' &&
      typeof cost.amount === 'number' &&
      cost.amount >= 0 && { costUsd: cost.amount })
  }
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content
  }
  if (typeof content === 'object' && content !== null) {
    const record = content as Record<string, unknown>
    if (typeof record['text'] === 'string') {
      return record['text']
    }
    if (typeof record['content'] === 'object' && record['content'] !== null) {
      return extractTextContent(record['content'])
    }
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => extractTextContent(item))
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

export function normalizeAcpSessionUpdate(params: unknown): UnifiedAgentEvent[] {
  if (typeof params !== 'object' || params === null) {
    return []
  }
  const update = ((params as Record<string, unknown>)['update'] ?? params) as Record<
    string,
    unknown
  >
  const kind = update['sessionUpdate']
  if (typeof kind !== 'string') {
    return []
  }

  if (
    kind === 'session_info_update' &&
    typeof update['title'] === 'string' &&
    update['title'].trim()
  ) {
    return [{ type: 'session_title', title: update['title'] }]
  }

  if (kind === 'agent_thought_chunk') {
    const text = extractTextContent(update['content'])
    return text ? [{ type: 'thinking_delta', text }] : []
  }

  if (kind === 'agent_message_chunk') {
    const text = extractTextContent(update['content'])
    return text
      ? [
          {
            type: 'message_delta',
            text,
            ...(typeof update['messageId'] === 'string' && { itemId: update['messageId'] })
          }
        ]
      : []
  }

  if (kind === 'tool_call') {
    const toolCallId = typeof update['toolCallId'] === 'string' ? update['toolCallId'] : ''
    const name =
      typeof update['title'] === 'string'
        ? update['title']
        : typeof update['kind'] === 'string'
          ? update['kind']
          : 'tool'
    if (!toolCallId) {
      return []
    }
    return [
      {
        type: 'tool_start',
        toolCallId,
        name,
        input: update['rawInput'] ?? update['locations']
      }
    ]
  }

  if (kind === 'tool_call_update') {
    const toolCallId = typeof update['toolCallId'] === 'string' ? update['toolCallId'] : ''
    const status = update['status']
    if (!toolCallId || (status !== 'completed' && status !== 'failed' && status !== 'error')) {
      return []
    }
    const output = extractTextContent(update['content'] ?? update['rawOutput'])
    return [
      {
        type: 'tool_end',
        toolCallId,
        status: status === 'completed' ? 'ok' : 'error',
        ...(output ? { output } : {})
      }
    ]
  }

  return []
}
