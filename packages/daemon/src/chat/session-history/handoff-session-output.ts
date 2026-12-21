import type { SessionTurn } from '@cowoo/shared'

const REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/(authorization\s*[:=]\s*bearer\s+)[^\s"']+/gi, '$1[REDACTED]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/-]{12,}=*/g, '$1[REDACTED]'],
  [/\b(?:sk|pk|rk|ghp|gho|github_pat|xoxb|xoxp|glpat)[_-][A-Za-z0-9_-]{10,}\b/g, '[REDACTED]'],
  [
    /((?:api[_-]?key|access[_-]?token|secret|password|passwd|token)["']?\s*[:=]\s*)(?:"[^"\n]*(?:"|$)|'[^'\n]*(?:'|$)|[^\s"'`]+)/gim,
    '$1[REDACTED]'
  ],
  [/(https?:\/\/[^:\s/]+:)[^@\s/]+@/g, '$1[REDACTED]@']
]

const MAX_TOOL_EXCERPT_CHARS = 700
const MAX_TOOL_OUTPUT_PER_TURN_CHARS = 2_400

export function redactHandoffText(text: string): string {
  let result = text.replace(
    /<referenced_session\b[^>]*>[\s\S]*?(?:<\/referenced_session>|$)/gi,
    '[nested session reference omitted]'
  )
  for (const [pattern, replacement] of REDACTION_PATTERNS) {
    result = result.replace(pattern, replacement)
  }
  return result
}

export function clipHandoffText(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}\n[excerpt truncated]`
}

export function formatHandoffTurns(
  turns: readonly SessionTurn[],
  includeToolOutput: boolean
): string {
  return turns
    .map((turn) => {
      const speaker = turn.role === 'user' ? 'User' : 'Assistant'
      const body = clipHandoffText(redactHandoffText(turn.content).trim(), 8192)
      const tools = turn.steps.filter((step) => step.kind === 'tool')
      const toolNames = tools.length
        ? ` [tools: ${tools
            .slice(0, 8)
            .map((step) => `${step.name}${step.status ? ` (${step.status})` : ''}`)
            .join(', ')}]`
        : ''
      const lines = [
        `[Turn ${turn.index + 1} · ${speaker}]${toolNames}`,
        body || '(no visible text)'
      ]
      if (includeToolOutput && tools.length > 0) {
        let remaining = MAX_TOOL_OUTPUT_PER_TURN_CHARS
        const excerpts: string[] = []
        for (const step of tools) {
          if (!step.summary.trim() || remaining <= 0) continue
          const redacted = redactHandoffText(step.summary)
          const excerpt = clipHandoffText(redacted, Math.min(MAX_TOOL_EXCERPT_CHARS, remaining))
          excerpts.push(`- ${step.name}: ${excerpt}`)
          remaining -= excerpt.length
        }
        if (excerpts.length > 0) {
          lines.push('[Tool output excerpts — redacted and length-limited]', ...excerpts)
        }
      }
      if (turn.truncated) lines.push('[Source turn was truncated by the transcript reader]')
      return lines.join('\n')
    })
    .join('\n\n')
}

export function formatHandoffOutline(turns: readonly SessionTurn[]): string {
  return turns
    .map((turn) => {
      const body = redactHandoffText(turn.content).replace(/\s+/g, ' ').trim().slice(0, 140)
      const toolNames = turn.steps
        .filter((step) => step.kind === 'tool')
        .slice(0, 6)
        .map((step) => step.name)
      const suffix = toolNames.length ? ` [tools: ${toolNames.join(', ')}]` : ''
      return `- Turn ${turn.index + 1} (${turn.role}): ${body || '(tool steps only)'}${suffix}`
    })
    .join('\n')
}
