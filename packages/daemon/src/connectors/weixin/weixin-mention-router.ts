import {
  isThreadArchived,
  type Agent,
  type DaemonWsEvent,
  type Project,
  type Thread
} from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import type {
  WeixinAccountRecord,
  WeixinRepository,
  WeixinSessionRecord
} from './weixin-repository.js'

export interface WeixinSlashCommandResult {
  readonly handled: boolean
  readonly replyText?: string
  readonly dispatch?: {
    readonly projectId: string
    readonly threadId: string
    readonly targetAgentId: string
    readonly bodyText: string
  }
}

export function resolveWeixinProjectManager(
  repository: ProjectRepository,
  project: Project
): Agent | null {
  const agents = repository.listProjectAgents(project.id)
  if (project.managerAgentId) {
    const manager = agents.find((a) => a.id === project.managerAgentId)
    if (manager) return manager
  }
  return agents[0] ?? null
}

export function formatNoProjectGuidance(projects: readonly Project[]): string {
  if (projects.length === 0) {
    return 'No Cowoo projects exist yet. Create a project in Cowoo Desktop first.'
  }
  const lines = ['No project selected yet:']
  projects.forEach((p, idx) => lines.push(`${idx + 1}. ${p.name}`))
  lines.push('Reply /use 1 to pick a project.')
  return lines.join('\n')
}

export function findLongestPrefixAgentMatch(
  text: string,
  agents: readonly Agent[]
): { readonly agent: Agent; readonly body: string } | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('@')) return null
  const afterAt = trimmed.slice(1)
  if (!afterAt) return null

  const sorted = agents.toSorted((a, b) => b.name.length - a.name.length)
  const lowerAfter = afterAt.toLowerCase()

  for (const agent of sorted) {
    const lowerName = agent.name.toLowerCase()
    if (!lowerAfter.startsWith(lowerName)) continue
    const boundary = afterAt[agent.name.length]
    if (boundary === undefined || /[\s,，:：]/.test(boundary)) {
      const rest = afterAt
        .slice(agent.name.length)
        .replace(/^[\s,，:：]+/, '')
        .trim()
      return { agent, body: rest }
    }
  }
  return null
}

export function handleWeixinMentionPrefix(
  deps: {
    readonly repository: ProjectRepository
    readonly weixinRepo: WeixinRepository
    readonly broadcast: (event: DaemonWsEvent) => void
    readonly broadcastOverview: () => void
  },
  account: WeixinAccountRecord,
  session: WeixinSessionRecord,
  text: string,
  now: number
): WeixinSlashCommandResult {
  const activeProjectId = session.activeProjectId ?? account.defaultProjectId
  const activeProject = activeProjectId ? deps.repository.getProjectById(activeProjectId) : null
  if (!activeProject) {
    return {
      handled: true,
      replyText: formatNoProjectGuidance(deps.repository.listProjects(false))
    }
  }

  const agents = deps.repository.listProjectAgents(activeProject.id)
  const match = findLongestPrefixAgentMatch(text, agents)
  if (!match) {
    const available =
      agents.length > 0
        ? agents.map((a) => `@${a.name}`).join(', ')
        : '(no active agents in this project)'
    return {
      handled: true,
      replyText: `Agent not found in ${activeProject.name}. Available agents: ${available}`
    }
  }

  const currentThread = session.activeThreadId
    ? deps.repository.getThreadById(session.activeThreadId)
    : null
  const isTaskThreadInProject =
    currentThread &&
    !isThreadArchived(currentThread) &&
    currentThread.projectId === activeProject.id &&
    !currentThread.directAgentId

  let targetThread: Thread | null = isTaskThreadInProject ? currentThread : null
  if (!targetThread) {
    targetThread = deps.repository.getOrCreateDirectThread(activeProject.id, match.agent.id)
    if (targetThread) deps.broadcast({ kind: 'thread_updated', thread: targetThread })
  }

  if (!targetThread) {
    return { handled: true, replyText: `Could not open conversation with @${match.agent.name}.` }
  }

  deps.weixinRepo.updateSessionPointer(
    account.ilinkBotId,
    account.ownerUserId,
    {
      activeProjectId: activeProject.id,
      activeThreadId: targetThread.id,
      activeAgentId: match.agent.id
    },
    now
  )
  deps.broadcastOverview()

  if (!match.body) {
    return {
      handled: true,
      replyText: `Switched default agent to @${match.agent.name} (${activeProject.name}${targetThread.directAgentId ? ' · Direct Chat' : ` · ${targetThread.title}`}).`
    }
  }

  return {
    handled: true,
    dispatch: {
      projectId: activeProject.id,
      threadId: targetThread.id,
      targetAgentId: match.agent.id,
      bodyText: match.body
    }
  }
}
