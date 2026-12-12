import type { Agent, Project, Thread } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ConnectorProviderId } from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'

export function formatChiefDirectMessageGuide(
  bindings: readonly ConnectorChannelBindingRecord[]
): string {
  const channels = bindings.toSorted(
    (a, b) => Number(b.scope === 'project') - Number(a.scope === 'project')
  )
  const summary = channels.length
    ? ['Connected channels:', ...channels.map((b) => `- **${b.groupName}** (${b.status})`)].join(
        '\n'
      )
    : 'Create a topic group in Cowoo Settings or Project settings.'
  return [
    '**Cowoo Chief Bot**',
    'Direct chat is reserved for the future Chief Agent.',
    '- Start a topic and @Chief Bot in a Project Topic Group to create a Thread routed to the project Lead.',
    '- DM a dedicated Agent Bot to chat 1:1 with that agent.',
    '',
    summary
  ].join('\n')
}

export interface ChiefTopicTarget {
  readonly agent: Agent
  readonly promptGuidance?: string
}

export function resolveChiefTopicTarget(
  project: Project,
  projectAgents: readonly Agent[]
): ChiefTopicTarget | null {
  const agent =
    projectAgents.find((candidate) => candidate.id === project.managerAgentId) ?? projectAgents[0]
  return agent ? { agent } : null
}

export function resolveLastThreadAgentId(db: DatabaseSync, threadId: string): string | null {
  const row = db
    .prepare(`
    SELECT COALESCE(sender_agent_id, target_agent_id) AS agent_id
    FROM messages
    WHERE thread_id = ? AND COALESCE(sender_agent_id, target_agent_id) IS NOT NULL
    ORDER BY created_at DESC, rowid DESC
    LIMIT 1
  `)
    .get(threadId) as { agent_id: string } | undefined
  return row?.agent_id ?? null
}

export function resolveGroupContinuation(input: {
  db: DatabaseSync
  project: Project
  projectAgents: readonly Agent[]
  binding: ConnectorChannelBindingRecord | null
  threadId: string
  lastAddressedAgentId?: string | null
}): ChiefTopicTarget | null {
  const { db, project, projectAgents, binding, threadId, lastAddressedAgentId } = input
  const recentId =
    binding?.scope === 'thread' ? resolveLastThreadAgentId(db, threadId) : lastAddressedAgentId
  const agent = projectAgents.find((candidate) => candidate.id === recentId)
  return agent ? { agent } : resolveChiefTopicTarget(project, projectAgents)
}

export function appendChiefGuidance(
  hints: Map<string, string>,
  agentId: string,
  guidance?: string
): void {
  if (!guidance) return
  const existing = hints.get(agentId)
  hints.set(agentId, existing ? `${existing}\n\n${guidance}` : guidance)
}

export function resolveDirectMessageRoute(deps: {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly bot: ConnectorBotRecord
  readonly provider: ConnectorProviderId
}):
  | {
      readonly ok: true
      readonly projectId: string
      readonly thread: Thread
      readonly agent: Agent
    }
  | { readonly ok: false; readonly notice?: string } {
  const { repository, connectorRepo, bot, provider } = deps
  if (bot.scope === 'global' || !bot.agentId) {
    return {
      ok: false,
      notice: formatChiefDirectMessageGuide(connectorRepo.listBindings(provider))
    }
  }
  const agent = repository.getAgentById(bot.agentId)
  if (!agent || agent.archivedAt != null) {
    return { ok: false, notice: 'This agent is archived or unavailable in Cowoo.' }
  }
  const projectId = agent.scope === 'global' ? bot.defaultProjectId : agent.projectId
  if (!projectId) {
    return {
      ok: false,
      notice:
        'Please choose a **Default Direct-Chat Project** for this Global Agent in Cowoo before messaging here.'
    }
  }
  const thread = repository.getOrCreateDirectThread(projectId, agent.id)
  return thread ? { ok: true, projectId, thread, agent } : { ok: false }
}
