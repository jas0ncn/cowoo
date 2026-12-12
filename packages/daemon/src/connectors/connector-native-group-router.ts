import type { InboundDispatchBatch } from './connector-forward-buffer.js'
import type { NormalizedInboundMessage } from '@cowoo/connector'
import type { Agent, Thread } from '@cowoo/shared'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import { ConnectorNativeGroupAuth } from './connector-native-group-auth.js'
import { nativeGroupSender } from './connector-native-group-access-store.js'
import { nativeGroupThreadKey } from './connector-native-group-repository.js'
import { sendConnectorReplyNotice } from './connector-inbound-interactions.js'
import type { ConnectorBotRecord } from './connector-repository.js'

export class ConnectorNativeGroupRouter {
  private readonly guidanceSent = new Set<string>()

  readonly auth: ConnectorNativeGroupAuth

  constructor(private readonly deps: ConnectorInboundRouterDeps) {
    this.auth = new ConnectorNativeGroupAuth(deps)
  }

  isAddressed(bot: ConnectorBotRecord, msg: NormalizedInboundMessage): boolean {
    return (
      msg.senderType === 'user' &&
      Boolean(bot.botOpenId && msg.mentions.some((mention) => mention.openId === bot.botOpenId))
    )
  }

  async resolveThread(
    bot: ConnectorBotRecord,
    batch: InboundDispatchBatch,
    now: number,
    owner: boolean,
    senderDisplayName: string,
    approvedOnce = false
  ): Promise<{ thread: Thread; agent: Agent } | undefined> {
    const msg = batch.primaryMessage
    const { repository, connectorRepo, turnRunner, db } = this.deps
    const replyInThread = nativeGroupThreadKey(msg) !== 'chat'
    const notice = (markdown: string) =>
      sendConnectorReplyNotice(this.deps, bot, msg, markdown, replyInThread)
    if (bot.scope === 'global' || !bot.agentId) {
      if (!owner) return
      const key = JSON.stringify([bot.id, msg.chatId])
      if (!this.guidanceSent.has(key)) {
        if (this.guidanceSent.size >= 1_000)
          this.guidanceSent.delete(this.guidanceSent.values().next().value!)
        this.guidanceSent.add(key)
        await notice(
          'I am Cowoo’s global default bot. Invite a dedicated Agent Bot from Agent → Connectors to collaborate in this group.'
        )
      }
      return
    }
    const agent = repository.getAgentById(bot.agentId)
    if (!agent || agent.archivedAt != null) return
    const projectId = agent.scope === 'global' ? bot.defaultProjectId : agent.projectId
    if (!projectId) {
      if (owner) await notice('Set a default project for this Agent Bot under Agent → Connectors.')
      return
    }
    const project = repository.getProjectById(projectId)
    if (
      !project ||
      !db.prepare('SELECT 1 FROM projects WHERE id = ? AND archived_at IS NULL').get(projectId)
    )
      return
    const command = msg.text.trim().toLowerCase()
    if (!owner) {
      const state = connectorRepo.ensureProvider(msg.provider)
      if (
        !state.enabled ||
        !state.allowlist.length ||
        !nativeGroupSender(msg) ||
        state.settings.nativeGroupAccessPolicy !== 'approve_per_request' ||
        command.startsWith('/')
      )
        return
    }
    if (command === '/clear' || command === '/stop' || command === '/status') {
      const sessions = connectorRepo.native.listSessions(msg)
      if (command === '/status') {
        const policy = connectorRepo.ensureProvider(msg.provider).settings.nativeGroupAccessPolicy
        await notice(
          [
            `**${agent.name}** · ${project.name}`,
            ...(['owner', 'collaborator'] as const).map((tier) => {
              const session = sessions.find(({ trust_tier }) => trust_tier === tier)
              const status = session && repository.getThreadById(session.thread_id)?.status
              return `${tier === 'owner' ? 'Owner' : 'Collaborator'} session: ${status ?? 'not started'}`
            }),
            `Group history: ${bot.missingOptionalScopes.includes('im:message.group_msg') ? 'permission needed' : 'enabled'}`,
            `Group access: ${policy === 'owner_only' ? 'Owner only' : 'Approve per request'}`
          ].join('\n')
        )

        return
      }
      if (command === '/stop') {
        for (const session of sessions) turnRunner.abortThread(session.thread_id)
      } else {
        if (sessions.some(({ thread_id }) => turnRunner.hasActiveTurnsInThread(thread_id))) {
          await notice('Stop the active turn before clearing this session.')
          return
        }
        connectorRepo.native.clearSessions(sessions)
      }
      await notice(
        command === '/stop'
          ? 'Stopped the current Cowoo session.'
          : 'Cleared the current Cowoo session.'
      )
      return
    }
    if (/^\/(allow(?:-session)?|deny|dismiss|new|agents)(\s|$)/i.test(command)) return
    const chatName = await this.getChatName(bot, msg)
    if (
      !connectorRepo.getBotById(bot.id)?.enabled ||
      repository.getAgentById(agent.id)?.archivedAt != null ||
      connectorRepo.getBindingByChatId(msg.provider, msg.chatId)
    )
      return
    if (!owner && !approvedOnce && !connectorRepo.nativeAccess.hasGrant(msg, now)) {
      await this.auth.requestAccess(bot, agent, batch, chatName, senderDisplayName, now)
      return
    }
    const threadId = connectorRepo.native.resolveSession(
      msg,
      projectId,
      agent.id,
      now,
      owner ? 'owner' : 'collaborator',
      chatName
    )
    const thread = repository.getThreadById(threadId)
    return thread ? { thread, agent } : undefined
  }

  private async getChatName(
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage
  ): Promise<string> {
    const adapter = this.deps.getAdapter(bot.provider)
    if (!adapter?.getChatInfo) return msg.chatId
    try {
      const credentials = await this.deps.getBotCredentials(bot)
      const info = credentials && (await adapter.getChatInfo(credentials, msg.chatId))
      return (info && info.name?.trim().slice(0, 120)) || msg.chatId
    } catch {
      return msg.chatId
    }
  }
}
