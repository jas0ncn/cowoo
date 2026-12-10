import type { HandoffEvent } from '@cowoo/shared'

export function buildHandoffPrompt(fromAgentName: string, handoff: HandoffEvent): string {
  const sections = [`[Task from "${fromAgentName}"]`, `Task: ${handoff.title}`, '', handoff.content]
  if (handoff.refs.length > 0) {
    sections.push('', 'Referenced paths / notes:', ...handoff.refs.map((ref) => `- ${ref}`))
  }
  return sections.join('\n')
}
