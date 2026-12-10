import type {
  BotCredentials,
  ConnectorProviderAdapter,
  NormalizedInboundAttachment,
  NormalizedInboundMessage
} from '@cowoo/connector'
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  type Agent,
  type AskUserQuestion,
  type MessageAttachment
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { saveThreadAttachment } from '../workspace/thread-attachments.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'
import type { ConnectorBindingWarning, DaemonWsEvent, Thread } from '@cowoo/shared'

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

export function parseConnectorSlashCommand(text: string): ParsedSlashCommand | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return null
  const [rawCmd, ...restParts] = trimmed.split(/\s+/)
  const cmd = rawCmd?.toLowerCase()
  const rest = restParts.join(' ').trim()
  switch (cmd) {
    case '/stop':
      return { command: 'stop', rest }
    case '/status':
      return { command: 'status', rest }
    case '/agents':
      return { command: 'agents', rest }
    case '/allow':
      return { command: 'allow', rest }
    case '/allow-session':
      return { command: 'allow-session', rest }
    case '/deny':
      return { command: 'deny', rest }
    case '/dismiss':
      return { command: 'dismiss', rest }
    default:
      return null
  }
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

export async function downloadInboundAttachments(input: {
  readonly adapter: ConnectorProviderAdapter
  readonly credentials: BotCredentials
  readonly paths: CowooPaths
  readonly threadId: string
  readonly messageId: string
  readonly attachments: readonly NormalizedInboundAttachment[]
}): Promise<{ readonly saved: MessageAttachment[]; readonly skippedNotes: string[] }> {
  const saved: MessageAttachment[] = []
  const skippedNotes: string[] = []
  let imageCount = 0
  let totalBytes = 0

  for (const item of input.attachments) {
    if (saved.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      skippedNotes.push(
        `Attachment limit (${MAX_ATTACHMENTS_PER_MESSAGE}) reached; remaining files skipped.`
      )
      break
    }
    if (item.kind === 'image' && imageCount >= MAX_IMAGES_PER_MESSAGE) {
      skippedNotes.push(`Image limit (${MAX_IMAGES_PER_MESSAGE}) reached; extra image skipped.`)
      continue
    }

    try {
      const downloaded = await input.adapter.downloadResource(input.credentials, {
        messageId: input.messageId,
        fileKey: item.fileKey,
        type: item.kind
      })
      const byteLength = downloaded.bytes.byteLength
      if (byteLength === 0) continue

      const singleLimit =
        item.kind === 'image' ? MAX_IMAGE_ATTACHMENT_BYTES : MAX_FILE_ATTACHMENT_BYTES
      if (byteLength > singleLimit) {
        skippedNotes.push(`Skipped oversized ${item.kind} "${item.fileName ?? item.fileKey}".`)
        continue
      }
      if (totalBytes + byteLength > MAX_TOTAL_ATTACHMENTS_BYTES) {
        skippedNotes.push('Total attachment quota (50 MB) exceeded; remaining files skipped.')
        break
      }

      const attachment = await saveThreadAttachment(input.paths, input.threadId, {
        name: item.fileName ?? downloaded.fileName,
        mimeType: item.mimeType ?? downloaded.mimeType ?? 'application/octet-stream',
        bytes: downloaded.bytes
      })
      saved.push(attachment)
      totalBytes += attachment.size
      if (attachment.kind === 'image') imageCount += 1
    } catch {
      skippedNotes.push(`Failed to download ${item.kind} "${item.fileName ?? item.fileKey}".`)
    }
  }

  return { saved, skippedNotes }
}
