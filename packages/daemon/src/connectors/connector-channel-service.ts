import { randomUUID } from 'node:crypto'
import {
  buildFeishuInteractiveCard,
  type BotCredentials,
  type ConnectorProviderAdapter
} from '@cowoo/connector'
import type { ConnectorChannelBinding, ConnectorProviderId } from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import { buildChannelWarning } from './connector-inbound-helpers.js'
import {
  toPublicBinding,
  type ConnectorBotRecord,
  type ConnectorChannelBindingRecord,
  type ConnectorRepository
} from './connector-repository.js'

export interface ProjectDeletionConnectorSnapshot {
  readonly bindings: readonly ConnectorChannelBindingRecord[]
  readonly otherBotAppIdsByChat: ReadonlyMap<string, readonly string[]>
  readonly projectScopedBotIds: readonly string[]
}

export interface ThreadDeletionConnectorSnapshot {
  readonly threadId: string
  readonly bindings: readonly ConnectorChannelBindingRecord[]
}

export interface ConnectorChannelServiceDeps {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly listProviderIds: () => readonly ConnectorProviderId[]
  readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
  readonly requireAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter
  readonly decryptBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
  readonly disconnectBotStream: (botId: string) => void
  readonly invalidateChatMembership: (chatId: string) => void
  readonly clearThreadRenderer: (threadId: string) => void
  readonly broadcastOverview: (provider: ConnectorProviderId) => void
}

export class ConnectorChannelService {
  constructor(private readonly deps: ConnectorChannelServiceDeps) {}

  async connectProjectChannel(
    provider: ConnectorProviderId,
    projectId: string,
    groupName?: string
  ): Promise<ConnectorChannelBinding> {
    const existing = this.deps.connectorRepo.getProjectBinding(provider, projectId)
    if (existing) return toPublicBinding(existing)
    const project = this.deps.repository.getProjectById(projectId)
    if (!project) throw new Error(`Project not found: ${projectId}`)
    return this.createAndBindChannel({
      provider,
      scope: 'project',
      projectId,
      threadId: null,
      chatMode: 'thread',
      groupName: groupName?.trim() || `[Cowoo] ${project.name}`
    })
  }

  async connectThreadChannel(
    provider: ConnectorProviderId,
    threadId: string,
    groupName?: string
  ): Promise<ConnectorChannelBinding> {
    const thread = this.deps.repository.getThreadById(threadId)
    if (!thread || thread.directAgentId) throw new Error(`Task thread not found: ${threadId}`)

    const projectBinding = this.deps.connectorRepo.getProjectBinding(provider, thread.projectId)
    const topicLink = this.deps.connectorRepo.getThreadLinkByThreadId(provider, threadId)
    if (projectBinding && topicLink && topicLink.externalChatId === projectBinding.externalChatId) {
      throw Object.assign(
        new Error('Thread is already synced via the project topic-message group.'),
        { statusCode: 409 }
      )
    }

    const existing = this.deps.connectorRepo.getThreadBinding(provider, threadId)
    if (existing) return toPublicBinding(existing)

    return this.createAndBindChannel({
      provider,
      scope: 'thread',
      projectId: thread.projectId,
      threadId: thread.id,
      chatMode: 'chat',
      groupName: groupName?.trim() || `[Cowoo] ${thread.title}`
    })
  }

  updateBindingStatus(bindingId: string, action: 'pause' | 'resume'): ConnectorChannelBinding {
    const existing = this.deps.connectorRepo.getBindingById(bindingId)
    if (!existing) throw new Error(`Binding not found: ${bindingId}`)
    const updated = this.deps.connectorRepo.updateBindingStatus(
      bindingId,
      action === 'pause' ? 'paused' : 'active'
    )!
    this.deps.broadcastOverview(updated.provider)
    return toPublicBinding(updated)
  }

  async disconnectBinding(bindingId: string): Promise<boolean> {
    const binding = this.deps.connectorRepo.getBindingById(bindingId)
    if (!binding) return false
    await this.bestEffortLeaveChannel(
      binding.provider,
      binding.projectId,
      binding.externalChatId,
      binding.creatingBotId
    )
    this.deps.connectorRepo.deleteBinding(bindingId)
    this.deps.invalidateChatMembership(binding.externalChatId)
    this.deps.broadcastOverview(binding.provider)
    return true
  }

  async autoInviteAgentBotToProjectChannels(bot: ConnectorBotRecord): Promise<void> {
    if (!bot.agentId) return
    const adapter = this.deps.requireAdapter(bot.provider)
    for (const binding of this.deps.connectorRepo.listBindings(bot.provider)) {
      if (binding.status !== 'active') continue
      const projectAgents = this.deps.repository.listProjectAgents(binding.projectId)
      if (!projectAgents.some((a) => a.id === bot.agentId)) continue
      const creatingBot = this.deps.connectorRepo.getBotById(binding.creatingBotId)
      if (!creatingBot || creatingBot.id === bot.id) continue
      const creds = await this.deps.decryptBotCredentials(creatingBot)
      if (!creds) continue
      const existing = await adapter.listChannelBots(creds, binding.externalChatId).catch(() => [])
      await adapter
        .inviteBots(
          creds,
          binding.externalChatId,
          [bot.externalAppId],
          Math.max(1, existing.length)
        )
        .catch(() => undefined)
      this.deps.invalidateChatMembership(binding.externalChatId)
    }
  }

  async onAgentArchived(agentId: string): Promise<void> {
    for (const provider of this.deps.listProviderIds()) {
      const bot = this.deps.connectorRepo.getAgentBot(provider, agentId)
      if (!bot) continue
      this.deps.disconnectBotStream(bot.id)
      this.deps.connectorRepo.updateBotState(bot.id, { enabled: false, status: 'disconnected' })
      for (const binding of this.deps.connectorRepo.listBindings(provider)) {
        const creatingBot = this.deps.connectorRepo.getBotById(binding.creatingBotId)
        const creds = creatingBot ? await this.deps.decryptBotCredentials(creatingBot) : null
        if (!creds) continue
        await this.deps
          .requireAdapter(provider)
          .removeBots(creds, binding.externalChatId, [bot.externalAppId])
          .catch(() => undefined)
        this.deps.invalidateChatMembership(binding.externalChatId)
      }
      this.deps.broadcastOverview(provider)
    }
  }

  onProjectArchived(projectId: string): void {
    const touched = new Set<ConnectorProviderId>()
    for (const binding of this.deps.connectorRepo.listProjectRelatedBindings(projectId)) {
      this.deps.connectorRepo.updateBindingStatus(binding.id, 'paused')
      touched.add(binding.provider)
    }
    for (const provider of touched) this.deps.broadcastOverview(provider)
  }

  captureProjectDeletionSnapshot(projectId: string): ProjectDeletionConnectorSnapshot {
    const bindings = this.deps.connectorRepo.listProjectRelatedBindings(projectId)
    const projectAgents = this.deps.repository.listProjectAgents(projectId)
    const otherBotAppIdsByChat = new Map<string, readonly string[]>()
    for (const binding of bindings) {
      const otherAppIds = this.deps.connectorRepo
        .listBots(binding.provider)
        .filter(
          (b) =>
            b.id !== binding.creatingBotId &&
            b.scope === 'agent' &&
            b.agentId &&
            projectAgents.some((a) => a.id === b.agentId)
        )
        .map((b) => b.externalAppId)
      otherBotAppIdsByChat.set(binding.externalChatId, otherAppIds)
    }
    const projectScopedBotIds = this.deps.connectorRepo
      .listBots()
      .filter((b) => {
        if (b.scope !== 'agent' || !b.agentId) return false
        const agent = this.deps.repository.getAgentById(b.agentId)
        return Boolean(agent && agent.scope !== 'global' && agent.projectId === projectId)
      })
      .map((b) => b.id)
    return { bindings, otherBotAppIdsByChat, projectScopedBotIds }
  }

  async finalizeProjectDeleted(snapshot: ProjectDeletionConnectorSnapshot): Promise<void> {
    const touched = new Set<ConnectorProviderId>()
    for (const botId of snapshot.projectScopedBotIds) {
      this.deps.disconnectBotStream(botId)
    }
    for (const binding of snapshot.bindings) {
      touched.add(binding.provider)
      const adapter = this.deps.getAdapter(binding.provider)
      const creatingBot = this.deps.connectorRepo.getBotById(binding.creatingBotId)
      const creds = creatingBot ? await this.deps.decryptBotCredentials(creatingBot) : null
      if (adapter && creatingBot && creds) {
        await adapter
          .removeBots(
            creds,
            binding.externalChatId,
            snapshot.otherBotAppIdsByChat.get(binding.externalChatId) ?? [],
            creatingBot.externalAppId
          )
          .catch(() => undefined)
      }
      this.deps.invalidateChatMembership(binding.externalChatId)
    }
    for (const provider of touched) this.deps.broadcastOverview(provider)
  }

  captureThreadDeletionSnapshot(threadId: string): ThreadDeletionConnectorSnapshot {
    const bindings: ConnectorChannelBindingRecord[] = []
    for (const provider of this.deps.listProviderIds()) {
      const binding = this.deps.connectorRepo.getThreadBinding(provider, threadId)
      if (binding) bindings.push(binding)
    }
    return { threadId, bindings }
  }

  async finalizeThreadDeleted(snapshot: ThreadDeletionConnectorSnapshot): Promise<void> {
    this.deps.clearThreadRenderer(snapshot.threadId)
    for (const binding of snapshot.bindings) {
      const creatingBot = this.deps.connectorRepo.getBotById(binding.creatingBotId)
      const creds = creatingBot ? await this.deps.decryptBotCredentials(creatingBot) : null
      if (creds) {
        await this.deps
          .requireAdapter(binding.provider)
          .sendCard(creds, {
            receiveIdType: 'chat_id',
            receiveId: binding.externalChatId,
            cardJson: buildFeishuInteractiveCard({ markdown: 'Thread deleted in Cowoo.' })
          })
          .catch(() => undefined)
      }
      await this.bestEffortLeaveChannel(
        binding.provider,
        binding.projectId,
        binding.externalChatId,
        binding.creatingBotId
      )
      this.deps.invalidateChatMembership(binding.externalChatId)
      this.deps.broadcastOverview(binding.provider)
    }
  }

  async onThreadRenamed(threadId: string, newTitle: string): Promise<void> {
    for (const provider of this.deps.listProviderIds()) {
      const binding = this.deps.connectorRepo.getThreadBinding(provider, threadId)
      if (!binding || binding.status !== 'active') continue
      const nextName = `[Cowoo] ${newTitle.trim()}`
      if (binding.groupName === nextName) continue
      const creatingBot = this.deps.connectorRepo.getBotById(binding.creatingBotId)
      const creds = creatingBot ? await this.deps.decryptBotCredentials(creatingBot) : null
      if (!creds) continue
      try {
        await this.deps
          .requireAdapter(provider)
          .updateChannelName(creds, binding.externalChatId, nextName)
        this.deps.connectorRepo.updateBindingGroupName(binding.id, nextName)
        this.deps.broadcastOverview(provider)
      } catch {
        // Best-effort sync of group title.
      }
    }
  }

  private async createAndBindChannel(input: {
    readonly provider: ConnectorProviderId
    readonly scope: 'project' | 'thread'
    readonly projectId: string
    readonly threadId: string | null
    readonly chatMode: 'thread' | 'chat'
    readonly groupName: string
  }): Promise<ConnectorChannelBinding> {
    const adapter = this.deps.requireAdapter(input.provider)
    const state = this.deps.connectorRepo.ensureProvider(input.provider)
    const owner = state.allowlist.find((e) => e.idType === 'union_id')
    if (!owner) {
      throw new Error(
        'No paired owner union_id found. Connect a Bot via QR scan or pair via 6-digit code first.'
      )
    }

    const projectAgents = this.deps.repository.listProjectAgents(input.projectId)
    const allBots = this.deps.connectorRepo.listBots(input.provider).filter((b) => b.enabled)
    const projectAgentBots = allBots.filter(
      (b) => b.scope === 'agent' && b.agentId && projectAgents.some((a) => a.id === b.agentId)
    )
    const creatingBot =
      this.deps.connectorRepo.getGlobalBot(input.provider) ?? projectAgentBots[0] ?? null
    if (!creatingBot) {
      throw new Error(
        'No connected Feishu Bot available. Connect a Bot in Settings > Connectors first.'
      )
    }

    const creds = await this.deps.decryptBotCredentials(creatingBot)
    if (!creds) throw new Error('Unable to decrypt creating Bot credentials')

    const created = await adapter.createChannel(creds, {
      name: input.groupName,
      chatMode: input.chatMode,
      ownerUnionId: owner.id,
      botAppIds: projectAgentBots.map((b) => b.externalAppId),
      idempotencyKey: randomUUID()
    })

    const warning = buildChannelWarning(
      created.skippedBotAppIds,
      created.botCapReached,
      projectAgentBots,
      (agentId) => this.deps.repository.getAgentById(agentId)?.name
    )

    const binding = this.deps.connectorRepo.createBinding({
      provider: input.provider,
      scope: input.scope,
      projectId: input.projectId,
      threadId: input.threadId,
      externalChatId: created.externalChatId,
      chatMode: input.chatMode,
      groupName: created.name,
      creatingBotId: creatingBot.id,
      warning
    })
    this.deps.invalidateChatMembership(created.externalChatId)
    this.deps.broadcastOverview(input.provider)
    return toPublicBinding(binding)
  }

  private async bestEffortLeaveChannel(
    provider: ConnectorProviderId,
    projectId: string,
    externalChatId: string,
    creatingBotId: string
  ): Promise<void> {
    const adapter = this.deps.getAdapter(provider)
    const creatingBot = this.deps.connectorRepo.getBotById(creatingBotId)
    if (!adapter || !creatingBot) return
    const creds = await this.deps.decryptBotCredentials(creatingBot)
    if (!creds) return

    const projectAgents = this.deps.repository.listProjectAgents(projectId)
    const otherAppIds = this.deps.connectorRepo
      .listBots(provider)
      .filter(
        (b) =>
          b.id !== creatingBot.id &&
          b.scope === 'agent' &&
          b.agentId &&
          projectAgents.some((a) => a.id === b.agentId)
      )
      .map((b) => b.externalAppId)

    await adapter
      .removeBots(creds, externalChatId, otherAppIds, creatingBot.externalAppId)
      .catch(() => undefined)
  }
}
