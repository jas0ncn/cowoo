import {
  formatStructuredAgentMention,
  isThreadArchived,
  messageAgentMentions,
  type Agent,
  type Project,
  type Message,
  type ScreenSnapSettings,
  type ScreenSnapTarget,
  type Thread
} from '@cowoo/shared'

export interface ScreenSnapProject {
  project: Project
  agents: Agent[]
  threads: Thread[]
}

export function findScreenSnapTarget(
  target: ScreenSnapTarget | null,
  roster: readonly ScreenSnapProject[]
) {
  if (!target) return null
  const entry = roster.find(({ project }) => project.id === target.projectId)
  const agent = entry?.agents.find((item) => item.id === target.agentId && item.archivedAt == null)
  if (!entry || !agent) return null
  const thread =
    target.kind === 'thread'
      ? entry.threads.find((item) => item.id === target.threadId && !item.directAgentId)
      : entry.threads.find((item) => item.directAgentId === agent.id)
  if (target.kind === 'thread' && (!thread || isThreadArchived(thread))) return null
  return { agent, thread, project: entry.project, teammates: entry.agents }
}

export function resolveDefaultScreenSnapTarget(
  settings: Pick<ScreenSnapSettings, 'lastTarget' | 'defaultTarget'>,
  workspace: ScreenSnapTarget | null,
  roster: readonly ScreenSnapProject[]
): ScreenSnapTarget | null {
  for (const target of [settings.lastTarget, settings.defaultTarget, workspace]) {
    if (findScreenSnapTarget(target, roster)) return target
  }
  for (const entry of roster) {
    const global = entry.agents.find(
      (agent) => agent.scope === 'global' && agent.archivedAt == null
    )
    if (global) return { kind: 'agent', projectId: entry.project.id, agentId: global.id }
  }
  for (const { project, agents } of roster) {
    const manager = agents.find(
      (agent) => agent.id === project.managerAgentId && agent.archivedAt == null
    )
    if (manager) return { kind: 'agent', projectId: project.id, agentId: manager.id }
  }
  return null
}

export function screenSnapMessageContent(
  content: string,
  thread: Thread,
  agent: Agent,
  teammates: readonly Agent[]
) {
  const trimmed = content.trim()
  const names = teammates.filter((item) => item.archivedAt == null).map((item) => item.name)
  if (
    thread.directAgentId ||
    messageAgentMentions(trimmed, names).some(({ name }) =>
      names.some((activeName) => activeName.toLowerCase() === name.toLowerCase())
    )
  )
    return trimmed
  return [formatStructuredAgentMention(agent.name), trimmed].filter(Boolean).join(' ')
}

export function pickGroupRecipient(
  draft: string,
  messages: readonly Message[],
  teammates: readonly Agent[],
  project: Project
) {
  const active = teammates.filter(({ archivedAt }) => archivedAt == null)
  const names = active.map(({ name }) => name)
  function mentioned(content: string) {
    for (const { name } of messageAgentMentions(content, names)) {
      const agent = active.find((item) => item.name.toLowerCase() === name.toLowerCase())
      if (agent) return agent
    }
  }
  const explicit = mentioned(draft)
  if (explicit) return explicit
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.senderType !== 'user') continue
    const addressed =
      mentioned(message.content) ?? active.find(({ id }) => message.targetAgentId === id)
    if (addressed) return addressed
  }
  return active.find(({ id }) => id === project.managerAgentId) ?? active[0]
}
