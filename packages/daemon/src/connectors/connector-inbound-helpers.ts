import type { NormalizedInboundMessage } from '@cowoo/connector'
import type {
  Agent,
  AskUserQuestion,
  ConnectorBindingWarning,
  DaemonWsEvent,
  Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'

export function buildChannelWarning(
  skippedBotAppIds: readonly string[],
  botCapReached: boolean,
  projectAgentBots: readonly ConnectorBotRecord[],
  resolveAgentName: (agentId: string) => string | undefined
): ConnectorBindingWarning | null {
  if (skippedBotAppIds.length === 0 && !botCapReached) return null
  const skippedAgentNames = skippedBotAppIds.map((appId) => {
    const match = projectAgentBots.find((b) => b.externalAppId === appId)
    return (match?.agentId ? resolveAgentName(match.agentId) : undefined) ?? match?.botName ?? appId
  })
  return {
    code: botCapReached ? 'bot_limit_reached' : 'bots_skipped',
    message: botCapReached
      ? 'Group reached the 15-bot limit. Remaining agents will reply via the default Bot.'
      : 'Some agent bots could not be invited and will reply via the default Bot.',
    skippedAgentNames
  }
}

export function resolveOrCreateGroupThread(deps: {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly binding: ConnectorChannelBindingRecord
  readonly msg: NormalizedInboundMessage
  readonly isStatusOnly: boolean
}): { readonly thread: Thread | null; readonly lastAddressedAgentId: string | null } {
  const { repository, connectorRepo, broadcast, binding, msg, isStatusOnly } = deps
  if (binding.scope === 'thread' && binding.threadId) {
    return { thread: repository.getThreadById(binding.threadId), lastAddressedAgentId: null }
  }
  if (binding.scope !== 'project') return { thread: null, lastAddressedAgentId: null }

  const externalThreadKey = msg.threadId ?? msg.rootId ?? msg.messageId
  const existingLink = connectorRepo.getThreadLinkByExternalKey(
    msg.provider,
    msg.chatId,
    externalThreadKey
  )
  if (existingLink) {
    return {
      thread: repository.getThreadById(existingLink.threadId),
      lastAddressedAgentId: existingLink.lastAddressedAgentId
    }
  }
  if (isStatusOnly) return { thread: null, lastAddressedAgentId: null }

  const project = repository.getProjectById(binding.projectId)
  if (!project) return { thread: null, lastAddressedAgentId: null }
  const titlePreview = msg.text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Feishu Topic'
  const thread = repository.createThread({
    projectId: binding.projectId,
    title: titlePreview,
    workspaceMode: project.defaultWorkspaceMode
  })
  broadcast({ kind: 'thread_updated', thread })
  connectorRepo.upsertThreadLink({
    provider: msg.provider,
    externalChatId: msg.chatId,
    externalThreadKey,
    threadId: thread.id,
    rootMessageId: msg.rootId ?? msg.messageId,
    lastAddressedAgentId: null
  })
  broadcast({
    kind: 'connector_updated',
    overview: connectorRepo.getProviderOverview(msg.provider)
  })
  return { thread, lastAddressedAgentId: null }
}

const MID_THREAD_CONTEXT_HINT =
  'You were mentioned mid-thread from a synced remote chat and do not have this thread’s earlier transcript in your session. State clearly if you need missing context before making assumptions.'

export function buildMidThreadContextHints(
  db: DatabaseSync,
  threadId: string,
  isDirect: boolean,
  targetAgents: readonly Agent[]
): Map<string, string> {
  const hints = new Map<string, string>()
  if (isDirect) return hints
  if (!db.prepare('SELECT 1 FROM messages WHERE thread_id = ? LIMIT 1').get(threadId)) return hints
  for (const agent of targetAgents) {
    const hasSession = db
      .prepare('SELECT 1 FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?')
      .get(threadId, agent.id)
    if (!hasSession) hints.set(agent.id, MID_THREAD_CONTEXT_HINT)
  }
  return hints
}

export interface ParsedSlashCommand {
  readonly command: 'stop' | 'status' | 'agents' | 'allow' | 'allow-session' | 'deny' | 'dismiss'
  readonly rest: string
}

const SLASH_COMMANDS = new Set<ParsedSlashCommand['command']>([
  'stop',
  'status',
  'agents',
  'allow',
  'allow-session',
  'deny',
  'dismiss'
])

export function parseConnectorSlashCommand(text: string): ParsedSlashCommand | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return null
  const [rawCmd, ...restParts] = trimmed.split(/\s+/)
  const cmd = rawCmd?.slice(1).toLowerCase() as ParsedSlashCommand['command'] | undefined
  if (!cmd || !SLASH_COMMANDS.has(cmd)) return null
  return { command: cmd, rest: restParts.join(' ').trim() }
}

export function formatAskUserQuestionCard(
  question: AskUserQuestion,
  index: number,
  total: number
): string {
  const header = `**[${index + 1}/${total}] ${question.header}**`
  if (question.isSecret) {
    return `${header}\n${question.question}\n\n🔒 This question requires secret input. Please answer on Cowoo Desktop (or reply \`/dismiss\` to cancel).`
  }

  const lines = [header, question.question]
  if (question.options.length > 0) {
    lines.push('')
    question.options.forEach((opt, i) => {
      const desc = opt.description ? ` — ${opt.description}` : ''
      lines.push(`${i + 1}. **${opt.label}**${desc}`)
    })
  }
  const hintParts: string[] = []
  if (question.options.length > 0) {
    hintParts.push(
      question.multiSelect
        ? 'Reply with option numbers (e.g. `1,3`)'
        : 'Reply with an option number (e.g. `1`)'
    )
  }
  if (question.allowOther) {
    hintParts.push('type a custom answer')
  }
  hintParts.push('or reply `/dismiss` to cancel')
  lines.push('', `_${hintParts.join(', ')}._`)
  return lines.join('\n')
}

export function parseAskUserReply(
  question: AskUserQuestion,
  replyText: string
):
  | { readonly ok: true; readonly values: string[] }
  | { readonly ok: false; readonly error: string } {
  const trimmed = replyText.trim()
  if (!trimmed) {
    return { ok: false, error: 'Please provide an answer or reply `/dismiss` to cancel.' }
  }

  if (question.options.length > 0) {
    const numberTokens = trimmed
      .split(/[,，\s]+/)
      .map((part) => part.trim())
      .filter(Boolean)
    const allNumeric = numberTokens.length > 0 && numberTokens.every((token) => /^\d+$/.test(token))

    if (allNumeric) {
      if (!question.multiSelect && numberTokens.length > 1) {
        return { ok: false, error: 'Please pick a single option number.' }
      }
      const labels: string[] = []
      for (const token of numberTokens) {
        const idx = Number(token) - 1
        const opt = question.options[idx]
        if (!opt) {
          return {
            ok: false,
            error: `Option ${token} is out of range (1-${question.options.length}).`
          }
        }
        if (!labels.includes(opt.label)) labels.push(opt.label)
      }
      return { ok: true, values: labels }
    }
  }

  if (!question.allowOther && question.options.length > 0) {
    return {
      ok: false,
      error: `Please reply with an option number (1-${question.options.length}) or \`/dismiss\`.`
    }
  }

  return { ok: true, values: [trimmed] }
}

export interface MentionResolutionResult {
  readonly targetAgents: Agent[]
  readonly blockedNotice?: { readonly bot: ConnectorBotRecord | null; readonly message: string }
}

export function resolveMentionedAgents(input: {
  readonly message: NormalizedInboundMessage
  readonly projectAgents: readonly Agent[]
  readonly allBots: readonly ConnectorBotRecord[]
  readonly lookupAgentById: (agentId: string) => Agent | null
}): MentionResolutionResult {
  const activeById = new Map(input.projectAgents.map((a) => [a.id, a]))
  const activeByLowerName = new Map(input.projectAgents.map((a) => [a.name.toLowerCase(), a]))
  const botsByOpenId = new Map<string, ConnectorBotRecord>()
  for (const bot of input.allBots) {
    if (bot.botOpenId) botsByOpenId.set(bot.botOpenId, bot)
  }

  const matched = new Map<string, Agent>()

  for (const mention of input.message.mentions) {
    if (mention.openId) {
      const bot = botsByOpenId.get(mention.openId)
      if (bot && bot.scope === 'agent' && bot.agentId) {
        const activeAgent = activeById.get(bot.agentId)
        if (activeAgent) {
          matched.set(activeAgent.id, activeAgent)
          continue
        }
        const anyAgent = input.lookupAgentById(bot.agentId)
        if (anyAgent?.archivedAt != null) {
          return {
            targetAgents: [],
            blockedNotice: {
              bot,
              message: `Agent **@${anyAgent.name}** is archived in Cowoo and cannot respond here.`
            }
          }
        }
        return {
          targetAgents: [],
          blockedNotice: {
            bot,
            message: `Bot **${bot.botName || bot.externalAppId}** belongs to another Cowoo project and is not in this project's active roster.`
          }
        }
      }
    }

    if (mention.name) {
      const byName = activeByLowerName.get(mention.name.trim().toLowerCase())
      if (byName) matched.set(byName.id, byName)
    }
  }

  // Also check explicit @AgentName text mentions when no bot open_id matched.
  for (const agent of input.projectAgents) {
    const escaped = agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`(^|\\s)@${escaped}(?=$|[\\s,.:;!?])`, 'i')
    if (pattern.test(input.message.text)) {
      matched.set(agent.id, agent)
    }
  }

  return { targetAgents: [...matched.values()] }
}

export function selectInboundTargetAgents(input: {
  readonly message: NormalizedInboundMessage
  readonly projectAgents: readonly Agent[]
  readonly managerAgentId?: string | null
  readonly directAgent?: Agent
  readonly lastAddressedAgentId?: string | null
  readonly allBots: readonly ConnectorBotRecord[]
  readonly lookupAgentById: (agentId: string) => Agent | null
}): MentionResolutionResult {
  if (input.directAgent) return { targetAgents: [input.directAgent] }
  const resolution = resolveMentionedAgents({
    message: input.message,
    projectAgents: input.projectAgents,
    allBots: input.allBots,
    lookupAgentById: input.lookupAgentById
  })
  if (resolution.blockedNotice) return resolution
  if (resolution.targetAgents.length > 0) return resolution
  const fallbackId =
    input.lastAddressedAgentId ?? input.managerAgentId ?? input.projectAgents[0]!.id
  const fallback =
    input.projectAgents.find((a) => a.id === fallbackId) ??
    input.projectAgents.find((a) => a.id === input.managerAgentId) ??
    input.projectAgents[0]!
  return { targetAgents: [fallback] }
}

export function resolveDirectMessageRoute(deps: {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly bot: ConnectorBotRecord
  readonly provider: NormalizedInboundMessage['provider']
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
    const bindings = connectorRepo.listBindings(provider)
    const list = bindings.length
      ? bindings.map((b) => `- **${b.groupName}** (${b.status})`).join('\n')
      : '_No synced groups yet._'
    return {
      ok: false,
      notice: `**Cowoo Default Bot**\nConnected channels:\n${list}\n\nSend messages inside a synced group or DM a dedicated Agent Bot.`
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

export function authorizeInboundSender(input: {
  readonly connectorRepo: ConnectorRepository
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly msg: NormalizedInboundMessage
}): ReturnType<ConnectorRepository['ensureProvider']> | null {
  const { connectorRepo, broadcast, msg } = input
  const providerState = connectorRepo.ensureProvider(msg.provider)
  if (!providerState.enabled || providerState.allowlist.length === 0) return null
  const isAuthorized = providerState.allowlist.some(
    (entry) =>
      (entry.idType === 'union_id' && msg.senderUnionId === entry.id) ||
      (entry.idType === 'open_id' && msg.senderOpenId === entry.id)
  )
  if (!isAuthorized) return null
  if (
    msg.senderUnionId &&
    msg.senderOpenId &&
    connectorRepo.upgradeAllowlistOpenIdToUnionId(msg.provider, msg.senderOpenId, msg.senderUnionId)
  ) {
    broadcast({
      kind: 'connector_updated',
      overview: connectorRepo.getProviderOverview(msg.provider)
    })
  }
  return providerState
}
