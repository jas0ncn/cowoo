import {
  displayStructuredAgentMentions,
  type AskUserQuestion,
  type HandoffEvent,
  type Message,
  type PendingApprovalInteraction
} from '@cowoo/shared'

const DESKTOP_QUOTE_MAX_CHARS = 100

export function formatWeixinAskUserQuestion(
  question: AskUserQuestion,
  index: number,
  total: number,
  agentName: string
): string {
  if (question.isSecret) {
    return '[Sensitive Input Required] Please answer this question in Cowoo Desktop.'
  }

  const lines: string[] = [`[Question ${index + 1}/${total} · @${agentName}]`, question.question]
  if (question.options.length > 0) {
    question.options.forEach((opt, i) => {
      const desc = opt.description ? ` — ${opt.description}` : ''
      lines.push(`${i + 1}. ${opt.label}${desc}`)
    })
  }
  const hints: string[] = []
  if (question.options.length > 0) {
    hints.push(question.multiSelect ? 'option numbers (e.g. 1,2)' : 'option number (e.g. 1)')
  }
  if (question.allowOther) {
    hints.push('custom text')
  }
  hints.push('/dismiss')
  lines.push('', `Reply ${hints.join(', ')}.`)
  return lines.join('\n')
}

export function formatWeixinApprovalPrompt(
  interaction: PendingApprovalInteraction,
  agentName: string
): string {
  const hasSession = interaction.options.some((opt) => opt.kind === 'allow_session')
  const replyHint = hasSession
    ? 'Reply /allow, /allow-session, or /deny.'
    : 'Reply /allow or /deny.'
  return [`[Permission Required · @${agentName}]`, interaction.title, '', replyHint].join('\n')
}

export function formatWeixinHandoffGuardPrompt(
  handoff: HandoffEvent,
  fromName: string,
  toName: string
): string {
  return [
    `[Handoff Guard · @${fromName} -> @${toName}]`,
    handoff.title,
    '',
    'Reply /allow to continue or /deny to cancel.'
  ].join('\n')
}

export function truncateWeixinDesktopPrompt(content: string): string | null {
  const cleaned = displayStructuredAgentMentions(content)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(@\S+)\s+\1(?=\s|$)/i, '$1')
  if (!cleaned) return null
  return cleaned.length > DESKTOP_QUOTE_MAX_CHARS
    ? `${cleaned.slice(0, DESKTOP_QUOTE_MAX_CHARS)}…`
    : cleaned
}

export function decorateWeixinAgentReply(message: Message, desktopPrefix: string | null): string {
  const parts: string[] = []
  if (desktopPrefix) {
    parts.push(`[From Desktop] ${desktopPrefix}`)
  }
  parts.push(message.content.trim())
  if (message.attachments && message.attachments.length > 0) {
    parts.push('[Attachments available in Cowoo Desktop]')
  }
  return parts.join('\n\n')
}
