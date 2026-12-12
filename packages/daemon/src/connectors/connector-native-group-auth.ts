import type { InboundDispatchBatch } from './connector-forward-buffer.js'
import { sendConnectorReplyNotice } from './connector-inbound-interactions.js'
import { buildFeishuInteractiveCard, type NormalizedInboundMessage } from '@cowoo/connector'
import type {
  Agent,
  ConnectorProviderId,
  NativeGroupAccessDecision,
  NativeGroupAccessRequest
} from '@cowoo/shared'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import { nativeGroupSender } from './connector-native-group-access-store.js'
import { nativeGroupThreadKey } from './connector-native-group-repository.js'
import type { ConnectorBotRecord } from './connector-repository.js'

export function nativeGroupOwner(
  deps: Pick<ConnectorInboundRouterDeps, 'connectorRepo'>,
  provider: ConnectorProviderId
) {
  const { allowlist } = deps.connectorRepo.ensureProvider(provider)
  return allowlist.find((entry) => entry.idType === 'union_id') ?? allowlist[0]
}

export function escapeNativeGroupCardText(text: string): string {
  return text
    .replace(/[\r\n]/g, ' ')
    .replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!)
    .replace(/[\\`*_[\]()]/g, '\\$&')
}

export class ConnectorNativeGroupAuth {
  private readonly running = new Map<string, string | null>()
  private readonly rate = new Map<string, number[]>()
  private readonly accessCards = new Map<string, string>()

  constructor(private readonly deps: ConnectorInboundRouterDeps) {}

  publishOverview(provider: ConnectorProviderId): void {
    this.deps.broadcast({
      kind: 'connector_updated',
      overview: this.deps.connectorRepo.getProviderOverview(provider)
    })
  }

  async requestAccess(
    bot: ConnectorBotRecord,
    agent: Agent,
    batch: InboundDispatchBatch,
    chatName: string,
    senderDisplayName: string,
    now: number
  ): Promise<void> {
    const msg = batch.primaryMessage
    const sender = nativeGroupSender(msg)
    if (!sender) return
    const request = this.deps.connectorRepo.nativeAccess.buffer(
      {
        provider: msg.provider,
        botId: bot.id,
        agentId: agent.id,
        agentName: agent.name,
        externalChatId: msg.chatId,
        chatName,
        externalThreadKey: nativeGroupThreadKey(msg),
        senderId: sender.id,
        senderIdType: sender.type,
        senderDisplayName,
        createdAt: now
      },
      batch
    )
    if (!request) return
    this.publishOverview(msg.provider)
    await this.sendRequestCard(bot, request)
  }

  private async sendRequestCard(
    bot: ConnectorBotRecord,
    request: NativeGroupAccessRequest
  ): Promise<void> {
    const owner = nativeGroupOwner(this.deps, bot.provider)
    const adapter = this.deps.getAdapter(bot.provider)
    if (!owner || !adapter) return
    try {
      const creds = await this.deps.getBotCredentials(bot)
      if (!creds) return
      const escape = escapeNativeGroupCardText
      const sent = await adapter.sendCard(creds, {
        receiveIdType: owner.idType,
        receiveId: owner.id,
        cardJson: buildFeishuInteractiveCard({
          markdown: [
            '**Feishu group access request**',
            `${escape(request.senderDisplayName)} → ${escape(request.agentName)} in ${escape(request.chatName)}`,
            `> ${escape(request.messagePreview)}`,
            'Reply `/allow-once`, `/allow-user`, `/allow-group`, or `/deny` within 10 minutes.',
            `Request ID: \`${request.id}\``
          ].join('\n\n')
        })
      })
      if (this.accessCards.size >= 1_000)
        this.accessCards.delete(this.accessCards.keys().next().value!)
      this.accessCards.set(sent.externalMessageId, request.id)
    } catch {
      // The request remains available in Desktop Settings.
    }
  }

  findAccessRequest(
    bot: ConnectorBotRecord,
    command: NormalizedInboundMessage,
    requestId?: string
  ) {
    const pending = this.deps.connectorRepo.nativeAccess.listRequests(
      bot.provider,
      this.deps.now?.() ?? Date.now()
    )
    const id = requestId ?? (command.parentId ? this.accessCards.get(command.parentId) : undefined)
    if (command.parentId && !id) return undefined
    return pending.find((request) => request.botId === bot.id && (!id || request.id === id))
  }

  decide(provider: ConnectorProviderId, id: string, decision: NativeGroupAccessDecision) {
    const { connectorRepo } = this.deps
    if (
      connectorRepo.ensureProvider(provider).settings.nativeGroupAccessPolicy !==
      'approve_per_request'
    )
      return undefined
    return connectorRepo.nativeAccess.decide(
      provider,
      id,
      decision,
      this.deps.now?.() ?? Date.now()
    )
  }

  async handleAccessCommand(
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage,
    decide: (
      provider: ConnectorProviderId,
      id: string,
      decision: NativeGroupAccessDecision
    ) => Promise<boolean>
  ): Promise<boolean> {
    const now = this.deps.now?.() ?? Date.now()
    const notice = (text: string) => sendConnectorReplyNotice(this.deps, bot, msg, text)
    const [command, id] = msg.text.trim().split(/\s+/)
    if (command === '/revoke') {
      if (id) {
        const revoked = this.deps.connectorRepo.nativeAccess.revoke(bot.provider, id, now)
        if (revoked) this.publishOverview(bot.provider)
        await notice(revoked ? 'Group access revoked.' : 'Group grant not found.')
      } else {
        const grants = this.deps.connectorRepo.nativeAccess.listGrants(bot.provider, now)
        await notice(
          grants.length
            ? grants.map((grant) => `- \`${grant.id}\` · ${grant.scope}`).join('\n')
            : 'No active native group grants.'
        )
      }
      return true
    }
    const decisions = {
      '/allow-once': 'allow_once',
      '/allow-user': 'allow_24h',
      '/allow-group': 'allow_group',
      '/deny': 'deny'
    } as const
    if (!command || !Object.hasOwn(decisions, command)) return false
    const request = this.findAccessRequest(bot, msg, id)
    if (!request) return command !== '/deny'
    await decide(bot.provider, request.id, decisions[command as keyof typeof decisions])
    return true
  }

  async runCollaborator(
    msg: NormalizedInboundMessage,
    threadId: string,
    now: number,
    run: () => Promise<void>
  ): Promise<void> {
    const sender = nativeGroupSender(msg)
    if (!sender) return
    const senderKey = JSON.stringify([msg.provider, sender.type, sender.id])
    const botKey = JSON.stringify([msg.receivingBotId, senderKey])
    for (const [key, times] of this.rate) {
      if (times.at(-1)! <= now - 60 * 60_000) this.rate.delete(key)
    }
    for (const [key, active] of this.running) {
      if (active && !this.deps.turnRunner.hasActiveTurnsInThread(active)) this.running.delete(key)
    }
    if (this.running.has(botKey) || this.deps.turnRunner.hasActiveTurnsInThread(threadId)) return
    const times = (this.rate.get(senderKey) ?? []).filter((time) => time > now - 60 * 60_000)
    if (times.length >= 10) return
    this.running.set(botKey, null)
    this.rate.set(senderKey, [...times, now])
    try {
      await run()
    } finally {
      if (this.deps.turnRunner.hasActiveTurnsInThread(threadId)) this.running.set(botKey, threadId)
      else this.running.delete(botKey)
    }
  }
}
