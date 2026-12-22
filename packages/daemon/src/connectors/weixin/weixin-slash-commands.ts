import { isThreadArchived, type DaemonWsEvent, type Project, type Thread } from '@cowoo/shared'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import {
  formatNoProjectGuidance,
  handleWeixinMentionPrefix,
  resolveWeixinProjectManager,
  type WeixinSlashCommandResult
} from './weixin-mention-router.js'
import type {
  WeixinAccountRecord,
  WeixinRepository,
  WeixinSessionRecord
} from './weixin-repository.js'

export { formatNoProjectGuidance, type WeixinSlashCommandResult }

export interface WeixinSlashCommandDeps {
  readonly repository: ProjectRepository
  readonly weixinRepo: WeixinRepository
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    'abortThread' | 'hasActiveTurnsInThread' | 'listThreadInteractions' | 'listThreadHandoffs'
  >
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly broadcastOverview: () => void
  readonly now?: () => number
}

export function listActiveWeixinTaskThreads(
  repository: ProjectRepository,
  projectId: string
): Thread[] {
  return repository
    .listProjectThreads(projectId)
    .filter((t) => !t.directAgentId && !isThreadArchived(t))
    .toSorted((a, b) => {
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
      if (pinDiff !== 0) return pinDiff
      const timeA = a.lastUserMessageAt ?? a.updatedAt ?? a.createdAt
      const timeB = b.lastUserMessageAt ?? b.updatedAt ?? b.createdAt
      return timeB - timeA
    })
    .slice(0, 10)
}

export function handleWeixinSlashOrMention(
  deps: WeixinSlashCommandDeps,
  account: WeixinAccountRecord,
  session: WeixinSessionRecord,
  rawText: string
): WeixinSlashCommandResult {
  const text = rawText.trim()
  if (!text) return { handled: false }
  const now = deps.now ? deps.now() : Date.now()

  if (text.startsWith('@')) {
    return handleWeixinMentionPrefix(deps, account, session, text, now)
  }
  if (!text.startsWith('/')) return { handled: false }

  const firstSpace = text.search(/\s/)
  const cmd = (firstSpace >= 0 ? text.slice(1, firstSpace) : text.slice(1)).toLowerCase()
  const arg = firstSpace >= 0 ? text.slice(firstSpace + 1).trim() : ''

  if (cmd === 'help') {
    return {
      handled: true,
      replyText: [
        'Cowoo WeChat Commands:',
        '/projects — list projects',
        '/use <num|name> — switch project',
        '/threads — list task threads (0 = Direct Chat)',
        '/threads <num> — switch thread (alias /thread <num>)',
        '/new [title] — create new task thread',
        '/agents — list agents in current project',
        '@AgentName [msg] — switch or message an agent',
        '/status — current project, thread, and turn state',
        '/stop — abort running turn in current thread',
        '/allow, /allow-session, /deny, /dismiss — respond to approvals & questions'
      ].join('\n')
    }
  }

  if (cmd === 'projects') {
    const projects = deps.repository.listProjects(false)
    if (projects.length === 0) return { handled: true, replyText: 'No active projects.' }
    const lines = ['Projects:']
    projects.forEach((p, idx) => {
      lines.push(`${idx + 1}. ${p.name}${p.id === session.activeProjectId ? ' [current]' : ''}`)
    })
    lines.push('Reply /use <number or name> to switch.')
    return { handled: true, replyText: lines.join('\n') }
  }

  if (cmd === 'use') {
    return handleUseProject(deps, account, arg, now)
  }

  if (cmd === 'threads' || cmd === 'thread') {
    return handleThreadsCommand(deps, account, session, arg, now)
  }

  if (cmd === 'new') {
    const project = resolveActiveProject(deps, account, session)
    if (!project) {
      return {
        handled: true,
        replyText: formatNoProjectGuidance(deps.repository.listProjects(false))
      }
    }
    const manager = resolveWeixinProjectManager(deps.repository, project)
    const thread = deps.repository.createThread({
      projectId: project.id,
      title: arg || 'New Thread',
      workspaceMode: project.defaultWorkspaceMode
    })
    deps.broadcast({ kind: 'thread_updated', thread })
    deps.weixinRepo.updateSessionPointer(
      account.ilinkBotId,
      account.ownerUserId,
      {
        activeProjectId: project.id,
        activeThreadId: thread.id,
        activeAgentId: manager?.id ?? null
      },
      now
    )
    deps.broadcastOverview()
    return {
      handled: true,
      replyText: `Created thread "${thread.title}" in ${project.name}${manager ? ` (@${manager.name})` : ''}.`
    }
  }

  if (cmd === 'agents') {
    const project = resolveActiveProject(deps, account, session)
    if (!project) {
      return {
        handled: true,
        replyText: formatNoProjectGuidance(deps.repository.listProjects(false))
      }
    }
    const agents = deps.repository.listProjectAgents(project.id)
    if (agents.length === 0) {
      return { handled: true, replyText: `No active agents in ${project.name}.` }
    }
    const lines = [`Agents in ${project.name}:`]
    for (const agent of agents) {
      const marker = agent.id === session.activeAgentId ? ' [current]' : ''
      const summary = agent.scopeSummary ? ` — ${agent.scopeSummary}` : ''
      lines.push(`@${agent.name}${summary}${marker}`)
    }
    return { handled: true, replyText: lines.join('\n') }
  }

  if (cmd === 'status') {
    return handleStatusCommand(deps, account, session)
  }

  if (cmd === 'stop') {
    if (!session.activeThreadId) return { handled: true, replyText: 'No active turn running.' }
    const aborted = deps.turnRunner.abortThread(session.activeThreadId)
    return {
      handled: true,
      replyText: aborted ? 'Stopped active turn.' : 'No active turn running.'
    }
  }

  return { handled: false }
}

function resolveActiveProject(
  deps: WeixinSlashCommandDeps,
  account: WeixinAccountRecord,
  session: WeixinSessionRecord
): Project | null {
  const id = session.activeProjectId ?? account.defaultProjectId
  return id ? deps.repository.getProjectById(id) : null
}

function handleUseProject(
  deps: WeixinSlashCommandDeps,
  account: WeixinAccountRecord,
  arg: string,
  now: number
): WeixinSlashCommandResult {
  if (!arg) return { handled: true, replyText: 'Usage: /use <number or project name>' }
  const projects = deps.repository.listProjects(false)
  let chosen: Project | undefined
  if (/^\d+$/.test(arg)) chosen = projects[Number.parseInt(arg, 10) - 1]
  if (!chosen) chosen = projects.find((p) => p.name.toLowerCase() === arg.toLowerCase())
  if (!chosen) {
    return {
      handled: true,
      replyText: `Project "${arg}" not found. Reply /projects to see available projects.`
    }
  }
  const manager = resolveWeixinProjectManager(deps.repository, chosen)
  if (!manager) return { handled: true, replyText: `Project ${chosen.name} has no active agents.` }
  const direct = deps.repository.getOrCreateDirectThread(chosen.id, manager.id)
  if (!direct) return { handled: true, replyText: `Could not open Direct Chat for ${chosen.name}.` }

  deps.broadcast({ kind: 'thread_updated', thread: direct })
  deps.weixinRepo.updateSessionPointer(
    account.ilinkBotId,
    account.ownerUserId,
    { activeProjectId: chosen.id, activeThreadId: direct.id, activeAgentId: manager.id },
    now
  )
  deps.broadcastOverview()
  return {
    handled: true,
    replyText: `Switched to project ${chosen.name} · Direct Chat (@${manager.name}).\nReply /threads to pick a thread or /new to start one.`
  }
}

function handleThreadsCommand(
  deps: WeixinSlashCommandDeps,
  account: WeixinAccountRecord,
  session: WeixinSessionRecord,
  arg: string,
  now: number
): WeixinSlashCommandResult {
  const project = resolveActiveProject(deps, account, session)
  if (!project) {
    return {
      handled: true,
      replyText: formatNoProjectGuidance(deps.repository.listProjects(false))
    }
  }
  const taskThreads = listActiveWeixinTaskThreads(deps.repository, project.id)
  const activeAgent =
    (session.activeAgentId ? deps.repository.getAgentById(session.activeAgentId) : null) ??
    resolveWeixinProjectManager(deps.repository, project)

  if (!arg) {
    const current = session.activeThreadId
      ? deps.repository.getThreadById(session.activeThreadId)
      : null
    const lines = [
      `Threads in ${project.name}:`,
      `0. Direct Chat (@${activeAgent?.name ?? 'Manager'})${current?.directAgentId ? ' [current]' : ''}`
    ]
    taskThreads.forEach((t, idx) => {
      lines.push(`${idx + 1}. ${t.title}${t.id === session.activeThreadId ? ' [current]' : ''}`)
    })
    lines.push('Reply /threads <number> to switch, or /new [title] to create one.')
    return { handled: true, replyText: lines.join('\n') }
  }

  if (!/^\d+$/.test(arg)) {
    return { handled: true, replyText: 'Usage: /threads <number> (0 for Direct Chat)' }
  }

  const num = Number.parseInt(arg, 10)
  if (num === 0) {
    const targetAgent = activeAgent ?? resolveWeixinProjectManager(deps.repository, project)
    if (!targetAgent)
      return { handled: true, replyText: `Project ${project.name} has no active agents.` }
    const direct = deps.repository.getOrCreateDirectThread(project.id, targetAgent.id)
    if (!direct) return { handled: true, replyText: 'Could not open Direct Chat.' }
    deps.broadcast({ kind: 'thread_updated', thread: direct })
    deps.weixinRepo.updateSessionPointer(
      account.ilinkBotId,
      account.ownerUserId,
      { activeProjectId: project.id, activeThreadId: direct.id, activeAgentId: targetAgent.id },
      now
    )
    deps.broadcastOverview()
    return {
      handled: true,
      replyText: `Switched to Direct Chat (@${targetAgent.name}) in ${project.name}.`
    }
  }

  const picked = taskThreads[num - 1]
  if (!picked) {
    return {
      handled: true,
      replyText: `Thread #${num} not found. Reply /threads to view the list.`
    }
  }
  const targetAgent = activeAgent ?? resolveWeixinProjectManager(deps.repository, project)
  deps.weixinRepo.updateSessionPointer(
    account.ilinkBotId,
    account.ownerUserId,
    {
      activeProjectId: project.id,
      activeThreadId: picked.id,
      activeAgentId: targetAgent?.id ?? null
    },
    now
  )
  deps.broadcastOverview()
  return {
    handled: true,
    replyText: `Switched to thread "${picked.title}" (${project.name}${targetAgent ? ` · @${targetAgent.name}` : ''}).`
  }
}

function handleStatusCommand(
  deps: WeixinSlashCommandDeps,
  account: WeixinAccountRecord,
  session: WeixinSessionRecord
): WeixinSlashCommandResult {
  const project = session.activeProjectId
    ? deps.repository.getProjectById(session.activeProjectId)
    : null
  const thread = session.activeThreadId
    ? deps.repository.getThreadById(session.activeThreadId)
    : null
  const agent = session.activeAgentId ? deps.repository.getAgentById(session.activeAgentId) : null
  const running = thread ? deps.turnRunner.hasActiveTurnsInThread(thread.id) : false
  const pendingInteractions = thread
    ? deps.turnRunner.listThreadInteractions(thread.id).filter((i) => i.kind !== 'connector_auth')
        .length
    : 0
  const pendingHandoffs = thread
    ? deps.turnRunner.listThreadHandoffs(thread.id).filter((h) => h.status === 'pending_confirm')
        .length
    : 0
  return {
    handled: true,
    replyText: [
      `Project: ${project?.name ?? 'None'}`,
      `Thread: ${thread ? (thread.directAgentId ? `Direct Chat (${thread.title})` : thread.title) : 'None'}`,
      `Agent: ${agent ? `@${agent.name}` : 'None'}`,
      `Turn: ${running ? 'running' : 'idle'}`,
      `Pending approvals: ${pendingInteractions + pendingHandoffs}`,
      `WeChat session: ${account.status}`
    ].join('\n')
  }
}
