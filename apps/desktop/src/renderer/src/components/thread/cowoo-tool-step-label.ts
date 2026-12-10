import type { MessageStep } from '@cowoo/shared'
import type { TFunction } from 'i18next'
import type { ToolStepDescription } from './step-summary-formatter'

type ToolInput = Extract<MessageStep, { kind: 'tool' }>['input']

function readField(input: ToolInput, keys: readonly string[]): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const obj = input as Record<string, unknown>
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return null
}

/** Labels for Cowoo's own MCP tools, whose service name contains underscores. */
export function describeCowooToolStep(
  name: string,
  input: ToolInput,
  t: TFunction
): ToolStepDescription | null {
  const lower = name.toLowerCase()
  if (name === 'mcp__cowoo__handoff_to_agent' || lower === 'handoff_to_agent') {
    const target = readField(input, ['target_agent', 'to'])
    return target
      ? { kind: 'handoff', verb: t('trace.toolHandedOffTo'), target: `@${target}` }
      : { kind: 'handoff', verb: t('trace.toolHandedOff') }
  }
  if (lower === 'read_session_context' || lower === 'mcp__cowoo__read_session_context') {
    const mode = readField(input, ['mode'])
    return { kind: 'read', verb: 'Read referenced session', ...(mode && { target: `(${mode})` }) }
  }
  if (lower === 'search_session_context' || lower === 'mcp__cowoo__search_session_context') {
    const q = readField(input, ['query'])
    const target = q ? `"${q.slice(0, 32)}"` : undefined
    return { kind: 'search', verb: 'Searched referenced session', ...(target && { target }) }
  }
  if (lower === 'create_agent' || name === 'mcp__cowoo__create_agent') {
    const agentName = readField(input, ['name'])
    return agentName
      ? { kind: 'other', verb: t('trace.toolCreatedAgent'), target: `@${agentName}` }
      : { kind: 'other', verb: t('trace.toolCreatedAgent') }
  }
  if (lower.startsWith('browser_') || name.includes('__cowoo_browser__')) {
    const url = readField(input, ['url'])
    return url
      ? { kind: 'other', verb: t('trace.toolBrowsed'), target: url.slice(0, 60) }
      : { kind: 'other', verb: t('trace.toolBrowsed') }
  }
  return null
}
