import { bindVerifiedAccount } from './connector-woo-auto-bind.js'
import {
  buildFeishuInteractiveCard,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import type {
  ConnectorProviderId,
  DaemonWsEvent,
  PendingAskUserInteraction,
  Thread
} from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import {
  formatAskUserQuestionCard,
  normalizeAskUserReplyText,
  parseAskUserReply,
  type ParsedSlashCommand
} from './connector-inbound-helpers.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'

export async function tryHandleInboundPairingCode(deps: {
  readonly wooBridge?: import('./connector-woo-direct.js').WooDirectBridge
  readonly connectorRepo: ConnectorRepository
  readonly consumePairingCode: (provider: ConnectorProviderId, code: string) => boolean
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly replyNotice: (
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage,
    markdown: string,
    replyInThread?: boolean
  ) => Promise<void>
  readonly receivingBot: ConnectorBotRecord
  readonly msg: NormalizedInboundMessage
}): Promise<boolean> {
  const { receivingBot, msg, connectorRepo, consumePairingCode, broadcast, replyNotice } = deps
  const trimmed = msg.text.trim()
  if (
    msg.chatType !== 'p2p' ||
    msg.senderType !== 'user' ||
    receivingBot.scope !== 'global' ||
    !/^\d{6}$/.test(trimmed) ||
    !consumePairingCode(msg.provider, trimmed)
  ) {
    return false
  }
  const id = msg.senderUnionId ?? msg.senderOpenId
  if (id) {
    connectorRepo.upsertAllowlistEntry(msg.provider, {
      id,
      idType: msg.senderUnionId ? 'union_id' : 'open_id',
      source: 'pairing_code',
      verifiedWooAppId: receivingBot.externalAppId
    })
    const connected = await bindVerifiedAccount(connectorRepo, deps.wooBridge, receivingBot, {
      id,
      idType: msg.senderUnionId ? 'union_id' : 'open_id'
    })
    broadcast({
      kind: 'connector_updated',
      overview: connectorRepo.getProviderOverview(msg.provider)
    })
    broadcast({ kind: 'connector_pairing_updated', provider: msg.provider, pairing: null })
    await replyNotice(
      receivingBot,
      msg,
      connected
        ? '✅ Your account is now paired with Cowoo and connected to Woo direct chat. You can message Woo right here, or chat in synced groups and Agent Bots.'
        : '✅ Your account is now paired with Cowoo. You can message synced groups or Agent Bots, or switch your Woo direct chat account in Cowoo Desktop (Settings → Woo → Feishu).'
    )
  }
  return true
}

export async function tryHandleInboundSlashCommand(
  deps: {
    readonly repository: ProjectRepository
    readonly turnRunner: Pick<ThreadTurnRunner, 'abortThread' | 'hasActiveTurnsInThread'>
    readonly replyNotice: (
      bot: ConnectorBotRecord,
      msg: NormalizedInboundMessage,
      markdown: string,
      replyInThread?: boolean
    ) => Promise<void>
  },
  slash: ParsedSlashCommand,
  bot: ConnectorBotRecord,
  msg: NormalizedInboundMessage,
  projectId: string,
  thread: Thread,
  binding: ConnectorChannelBindingRecord | null,
  replyInThread: boolean
): Promise<boolean> {
  if (slash.command === 'stop') {
    const aborted = deps.turnRunner.abortThread(thread.id)
    await deps.replyNotice(
      bot,
      msg,
      aborted ? '🛑 Stopped active turns in this thread.' : 'No active turn is running.',
      replyInThread
    )
    return true
  }
  if (slash.command === 'status') {
    const active = deps.turnRunner.hasActiveTurnsInThread(thread.id)
    await deps.replyNotice(
      bot,
      msg,
      `**${thread.title}** · Sync: \`${binding?.status ?? 'active'}\` · Thread: \`${active ? 'running' : thread.status}\``,
      replyInThread
    )
    return true
  }
  if (slash.command === 'agents') {
    const lines = deps.repository
      .listProjectAgents(projectId)
      .map((a) => `- **@${a.name}**${a.scopeSummary ? ` — ${a.scopeSummary}` : ''}`)
    await deps.replyNotice(
      bot,
      msg,
      lines.length > 0 ? `**Project Roster**\n${lines.join('\n')}` : 'No active agents.',
      replyInThread
    )
    return true
  }
  return false
}

export interface AskUserCursor {
  questionIndex: number
  readonly answers: Record<string, string[]>
}

export interface InboundInteractionContext {
  readonly askUserCursors: Map<string, AskUserCursor>
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    | 'listThreadInteractions'
    | 'listThreadHandoffs'
    | 'respondToInteraction'
    | 'approveHandoff'
    | 'cancelHandoff'
  >
  readonly replyNotice: (
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage,
    markdown: string,
    replyInThread?: boolean
  ) => Promise<void>
}

export function ensureAskUserCursor(
  cursors: Map<string, AskUserCursor>,
  requestId: string
): AskUserCursor {
  let cursor = cursors.get(requestId)
  if (!cursor) {
    cursor = { questionIndex: 0, answers: {} }
    cursors.set(requestId, cursor)
  }
  return cursor
}

export async function tryHandleInboundBlockingInteraction(
  ctx: InboundInteractionContext,
  bot: ConnectorBotRecord,
  msg: NormalizedInboundMessage,
  thread: Thread,
  slash: ParsedSlashCommand | null,
  replyInThread: boolean
): Promise<boolean> {
  const pendingInteractions = ctx.turnRunner
    .listThreadInteractions(thread.id)
    .filter((item) => item.kind !== 'connector_auth')

  const activeInteraction = pendingInteractions[0]
  if (activeInteraction?.kind === 'approval') {
    if (
      slash?.command === 'allow' ||
      slash?.command === 'allow-session' ||
      slash?.command === 'deny'
    ) {
      const decision =
        slash.command === 'allow'
          ? 'allow_once'
          : slash.command === 'allow-session'
            ? 'allow_session'
            : 'deny'
      await ctx.turnRunner.respondToInteraction(activeInteraction.requestId, {
        kind: 'approval',
        decision
      })
      await ctx.replyNotice(
        bot,
        msg,
        decision === 'deny' ? '❌ Denied.' : `✅ Approved (${decision.replace('_', ' ')}).`,
        replyInThread
      )
      return true
    }
    return false
  }

  if (activeInteraction?.kind === 'ask_user') {
    return handleSequentialAskUserReply(ctx, bot, msg, activeInteraction, slash, replyInThread)
  }

  if (slash?.command === 'allow' || slash?.command === 'deny') {
    const pendingHandoff = ctx.turnRunner
      .listThreadHandoffs(thread.id)
      .find((h) => h.status === 'pending_confirm')
    if (pendingHandoff) {
      if (slash.command === 'allow') {
        ctx.turnRunner.approveHandoff(pendingHandoff.id)
        await ctx.replyNotice(bot, msg, '✅ Handoff approved and resumed.', replyInThread)
      } else {
        ctx.turnRunner.cancelHandoff(pendingHandoff.id)
        await ctx.replyNotice(bot, msg, '🛑 Handoff cancelled.', replyInThread)
      }
      return true
    }
  }

  return false
}

async function handleSequentialAskUserReply(
  ctx: InboundInteractionContext,
  bot: ConnectorBotRecord,
  msg: NormalizedInboundMessage,
  interaction: PendingAskUserInteraction,
  slash: ParsedSlashCommand | null,
  replyInThread: boolean
): Promise<boolean> {
  if (slash?.command === 'dismiss') {
    ctx.askUserCursors.delete(interaction.requestId)
    await ctx.turnRunner.respondToInteraction(interaction.requestId, {
      kind: 'ask_user',
      cancelled: true,
      answers: {}
    })
    await ctx.replyNotice(bot, msg, 'Question prompt dismissed.', replyInThread)
    return true
  }

  if (slash) return false

  const cursor = ensureAskUserCursor(ctx.askUserCursors, interaction.requestId)
  const question = interaction.questions[cursor.questionIndex]
  if (!question) return false

  if (question.isSecret) {
    await ctx.replyNotice(
      bot,
      msg,
      'This question requires secret input. Please answer on Cowoo Desktop (or reply `/dismiss` to cancel).',
      replyInThread
    )
    return true
  }

  const parsed = parseAskUserReply(question, normalizeAskUserReplyText(msg.text))
  if (!parsed.ok) {
    await ctx.replyNotice(bot, msg, parsed.error, replyInThread)
    return true
  }

  cursor.answers[question.id] = parsed.values
  cursor.questionIndex += 1

  if (cursor.questionIndex < interaction.questions.length) {
    const nextQuestion = interaction.questions[cursor.questionIndex]!
    await ctx.replyNotice(
      bot,
      msg,
      formatAskUserQuestionCard(nextQuestion, cursor.questionIndex, interaction.questions.length),
      replyInThread
    )
    return true
  }

  const finalAnswers = { ...cursor.answers }
  ctx.askUserCursors.delete(interaction.requestId)
  await ctx.turnRunner.respondToInteraction(interaction.requestId, {
    kind: 'ask_user',
    answers: finalAnswers
  })
  return true
}

export async function sendConnectorReplyNotice(
  deps: {
    readonly connectorRepo: ConnectorRepository
    readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
    readonly getBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
  },
  bot: ConnectorBotRecord,
  msg: NormalizedInboundMessage,
  markdown: string,
  replyInThread = false
): Promise<void> {
  const adapter = deps.getAdapter(bot.provider)
  const creds = await deps.getBotCredentials(bot)
  if (!adapter || !creds) return
  try {
    const sent = await adapter.sendCard(creds, {
      receiveIdType: 'chat_id',
      receiveId: msg.chatId,
      cardJson: buildFeishuInteractiveCard({ markdown }),
      replyToMessageId: msg.messageId,
      replyInThread
    })
    const existingBinding = deps.connectorRepo.getBindingByChatId(bot.provider, msg.chatId)
    if (existingBinding?.threadId) {
      deps.connectorRepo.recordOutboundMessage({
        provider: bot.provider,
        externalMessageId: sent.externalMessageId,
        cowooMessageId: null,
        threadId: existingBinding.threadId,
        botId: bot.id
      })
    }
  } catch {
    // Best-effort status reply.
  }
}
