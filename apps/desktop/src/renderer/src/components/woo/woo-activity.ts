import type { MessageStep } from '@cowoo/shared'

export function wooActivity(steps: readonly MessageStep[]) {
  const tool = steps.findLast((s) => s.kind === 'tool' && s.status === 'running')
  if (!tool || tool.kind !== 'tool') {
    return steps.some((s) => s.kind === 'tool') ? 'wooExperience.reply' : 'workspace.thinking'
  }
  // Never interpolate raw tool arguments, private notes or shell commands in the header.
  const input = tool.input
  if (!input || typeof input !== 'object') return 'wooExperience.working'
  let args: unknown
  if (/^(?:mcp__cowoo__)?cowoo$/i.test(tool.name) && 'args' in input) args = input.args
  if (
    /^(bash|shell|exec_command)$/i.test(tool.name) &&
    'command' in input &&
    typeof input.command === 'string' &&
    /^cowoo\s/.test(input.command)
  ) {
    args = input.command.split(/\s+/, 3).slice(1)
  }
  if (!Array.isArray(args)) return 'wooExperience.working'
  const [domain, action] = args
  switch (domain) {
    case 'work':
    case 'project':
    case 'thread':
      return 'wooExperience.projects'
    case 'profile':
    case 'memory':
      return action === 'update' || action === 'learn' || action === 'correct'
        ? 'wooExperience.saving'
        : 'wooExperience.preferences'
    case 'reminder':
    case 'briefing':
    case 'follow-up':
      return ['create', 'update', 'snooze', 'cancel', 'complete', 'pause', 'resume'].includes(
        action
      )
        ? 'wooExperience.scheduling'
        : 'wooExperience.checking'
    case 'agent':
    case 'woo':
      return action === 'list' ? 'wooExperience.working' : 'wooExperience.team'
    default:
      return 'wooExperience.working'
  }
}
