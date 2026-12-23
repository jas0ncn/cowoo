import { isCommandTool, toolCommand, type TokenUsage, type UnifiedAgentEvent } from '@cowoo/shared'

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

function toolInput(update: Record<string, unknown>): unknown {
  const input = update['rawInput']
  if (input != null && (typeof input !== 'object' || Object.keys(input).length > 0)) return input
  const locations = update['locations']
  return Array.isArray(locations) && locations.length ? locations : undefined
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
    const title =
      typeof update['title'] === 'string'
        ? update['title']
        : typeof update['kind'] === 'string'
          ? update['kind']
          : 'tool'
    if (!toolCallId) {
      return []
    }
    const input = toolInput(update)
    const name =
      update['kind'] === 'execute' && !isCommandTool(title) && toolCommand(input) ? 'shell' : title
    return [
      {
        type: 'tool_start',
        toolCallId,
        name,
        input
      }
    ]
  }

  if (kind === 'tool_call_update') {
    const toolCallId = typeof update['toolCallId'] === 'string' ? update['toolCallId'] : ''
    if (!toolCallId) return []
    const input = toolInput(update)
    const events: UnifiedAgentEvent[] =
      input === undefined ? [] : [{ type: 'tool_update', toolCallId, input }]
    const status = update['status']
    if (status === 'completed' || status === 'failed' || status === 'error') {
      const output = extractTextContent(update['content'] ?? update['rawOutput'])
      events.push({
        type: 'tool_end',
        toolCallId,
        status: status === 'completed' ? 'ok' : 'error',
        ...(output ? { output } : {})
      })
    }
    return events
  }

  return []
}
