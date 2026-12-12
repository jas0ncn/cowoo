import { buildFeishuInteractiveCard, type NormalizedInboundMessage } from '@cowoo/connector'
import type {
  ConnectorProviderId,
  InteractionResponseInput,
  NativeGroupToolApproval,
  PendingInteraction
} from '@cowoo/shared'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import { escapeNativeGroupCardText, nativeGroupOwner } from './connector-native-group-auth.js'
import type { ConnectorBotRecord } from './connector-repository.js'

type NativeInteraction = Exclude<PendingInteraction, { kind: 'connector_auth' }>

export interface NativeApprovalRecord {
  readonly summary: NativeGroupToolApproval
  readonly interaction: NativeInteraction
  dmMessageId?: string
}

type ApprovalDeps = ConnectorInboundRouterDeps & {
  readonly getActiveTurnOrigin?: (interaction: NativeInteraction) =>
    | {
        readonly externalMessageId?: string
        readonly senderDisplayName?: string
      }
    | undefined
}

export class ConnectorNativeGroupApprovals {
  constructor(private readonly deps: ApprovalDeps) {}

  private publish(provider: ConnectorProviderId): void {
    this.deps.broadcast({
      kind: 'connector_updated',
      overview: this.deps.connectorRepo.getProviderOverview(provider)
    })
  }

  async request(interaction: NativeInteraction): Promise<void> {
    const { connectorRepo, repository } = this.deps
    const session = connectorRepo.native.getSessionByThreadId(interaction.threadId)
    if (!session) return
    const bot = connectorRepo.getBotById(session.bot_id)
    const agent = repository.getAgentById(interaction.agentId)
    if (!bot?.enabled || !agent || agent.archivedAt != null) return
    const origin = this.deps.getActiveTurnOrigin?.(interaction)
    const summary: NativeGroupToolApproval = {
      requestId: interaction.requestId,
      provider: session.provider,
      botId: session.bot_id,
      agentId: agent.id,
      agentName: agent.name,
      externalChatId: session.external_chat_id,
      chatName: session.chat_name,
      senderDisplayName: origin?.senderDisplayName ?? 'Feishu member',
      title: interaction.kind === 'approval' ? interaction.title : 'Agent needs your input',
      action: interaction.kind === 'approval' ? interaction.action : 'ask_user',
      detail: interaction.kind === 'approval' ? interaction.detail : interaction.questions,
      ...(interaction.kind === 'approval' && {
        availableDecisions: interaction.options.map(({ kind }) => kind)
      }),
      createdAt: interaction.createdAt
    }
    const record: NativeApprovalRecord = { summary, interaction }
    connectorRepo.nativeApprovals.set(summary.requestId, record)
    this.publish(summary.provider)
    const adapter = this.deps.getAdapter(bot.provider)
    const owner = nativeGroupOwner(this.deps, bot.provider)
    if (!adapter || !owner) return
    try {
      const creds = await this.deps.getBotCredentials(bot)
      if (!creds || !connectorRepo.nativeApprovals.has(summary.requestId)) return
      const escape = escapeNativeGroupCardText
      const privateMarkdown = [
        `**${escape(summary.agentName)} · ${escape(summary.chatName)}**`,
        `Requested during a turn from ${escape(summary.senderDisplayName)}.`,
        escape(summary.title),
        interaction.kind === 'approval'
          ? interaction.options.some(({ kind }) => kind === 'allow_session')
            ? 'Reply `/allow`, `/allow-session`, or `/deny`, or review the request in Cowoo Settings.'
            : 'Reply `/allow` or `/deny`, or review the request in Cowoo Settings.'
          : 'Open Cowoo Settings to answer this question privately.'
      ].join('\n\n')
      const dm = adapter
        .sendCard(creds, {
          receiveIdType: owner.idType,
          receiveId: owner.id,
          cardJson: buildFeishuInteractiveCard({ markdown: privateMarkdown })
        })
        .then(
          (sent) => {
            record.dmMessageId = sent.externalMessageId
          },
          () => undefined
        )
      if (
        origin?.externalMessageId &&
        !connectorRepo.nativeStatusCards.has(interaction.messageId)
      ) {
        const sending = adapter
          .sendCard(creds, {
            receiveIdType: 'chat_id',
            receiveId: session.external_chat_id,
            replyToMessageId: origin.externalMessageId,
            replyInThread: session.chat_mode === 'thread',
            cardJson: buildFeishuInteractiveCard({ markdown: '⏳ Waiting for owner approval...' })
          })
          .then(
            (sent) => sent.externalMessageId,
            () => undefined
          )
        connectorRepo.nativeStatusCards.set(interaction.messageId, sending)
      }
      await dm
    } catch {
      // Desktop Settings retains the pending interaction.
    }
  }

  clear(id: string): void {
    const { nativeApprovals } = this.deps.connectorRepo
    const record = nativeApprovals.get(id)
    if (record && nativeApprovals.delete(id)) this.publish(record.summary.provider)
  }

  async respond(
    provider: ConnectorProviderId,
    id: string,
    response: InteractionResponseInput
  ): Promise<boolean> {
    const record = this.deps.connectorRepo.nativeApprovals.get(id)
    if (
      !record ||
      record.summary.provider !== provider ||
      record.interaction.kind !== response.kind
    )
      return false
    if (
      response.kind === 'approval' &&
      record.interaction.kind === 'approval' &&
      !record.interaction.options.some((option) => option.kind === response.decision)
    )
      return false
    const option =
      response.kind === 'approval' && record.interaction.kind === 'approval'
        ? record.interaction.options.find(({ kind }) => kind === response.decision)
        : undefined
    await this.deps.turnRunner.respondToInteraction(
      id,
      option && response.kind === 'approval' ? { ...response, optionId: option.id } : response
    )
    return true
  }

  async tryHandleOwnerDm(bot: ConnectorBotRecord, msg: NormalizedInboundMessage): Promise<boolean> {
    const [command, id] = msg.text.trim().split(/\s+/)
    if (command !== '/allow' && command !== '/allow-session' && command !== '/deny') return false
    const record = [...this.deps.connectorRepo.nativeApprovals.values()]
      .toReversed()
      .find(
        ({ summary, interaction, dmMessageId }) =>
          summary.botId === bot.id &&
          interaction.kind === 'approval' &&
          (id ? id === summary.requestId : !msg.parentId || msg.parentId === dmMessageId)
      )
    if (!record) return false
    return this.respond(bot.provider, record.summary.requestId, {
      kind: 'approval',
      decision:
        command === '/deny' ? 'deny' : command === '/allow-session' ? 'allow_session' : 'allow_once'
    })
  }
}
