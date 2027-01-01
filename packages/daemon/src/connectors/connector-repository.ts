import type { NativeApprovalRecord } from './connector-native-group-approvals.js'
import { ConnectorNativeGroupAccessStore } from './connector-native-group-access-store.js'
import {
  isVerifiedWooBotAccount,
  type WooDirectOwner,
  type ConnectorProviderId,
  type ConnectorProviderOverview,
  type ConnectorProviderSettings
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { ConnectorNativeGroupRepository } from './connector-native-group-repository.js'
import {
  ConnectorBindingRepository,
  toPublicBinding,
  type ConnectorChannelBindingRecord,
  type ConnectorThreadLinkRecord
} from './connector-binding-repository.js'
import {
  ConnectorBotRepository,
  toBotSummary,
  type ConnectorBotRecord
} from './connector-bot-repository.js'

export {
  toBotSummary,
  toPublicBinding,
  type ConnectorBotRecord,
  type ConnectorChannelBindingRecord,
  type ConnectorThreadLinkRecord
}

export class ConnectorRepository {
  readonly bots: ConnectorBotRepository
  readonly nativeStatusCards = new Map<string, Promise<string | undefined>>()
  readonly nativeApprovals = new Map<string, NativeApprovalRecord>()
  readonly nativeAccess: ConnectorNativeGroupAccessStore
  readonly native: ConnectorNativeGroupRepository
  readonly bindings: ConnectorBindingRepository

  constructor(db: DatabaseSync) {
    this.nativeAccess = new ConnectorNativeGroupAccessStore(db)
    this.native = new ConnectorNativeGroupRepository(db)
    this.bots = new ConnectorBotRepository(db)
    this.bindings = new ConnectorBindingRepository(db)
  }

  ensureProvider = (p: ConnectorProviderId) => this.bots.ensureProvider(p)
  updateProviderSettings = (
    p: ConnectorProviderId,
    patch: Partial<ConnectorProviderSettings> & { readonly enabled?: boolean }
  ) => this.bots.updateProviderSettings(p, patch)
  upsertAllowlistEntry: ConnectorBotRepository['upsertAllowlistEntry'] = (...a) =>
    this.bots.upsertAllowlistEntry(...a)
  upgradeAllowlistOpenIdToUnionId: ConnectorBotRepository['upgradeAllowlistOpenIdToUnionId'] = (
    ...a
  ) => this.bots.upgradeAllowlistOpenIdToUnionId(...a)
  removeAllowlistEntry: ConnectorBotRepository['removeAllowlistEntry'] = (...a) =>
    this.bots.removeAllowlistEntry(...a)
  getBotById = (id: string) => this.bots.getBotById(id)
  getGlobalBot = (p: ConnectorProviderId) => this.bots.getGlobalBot(p)
  getAgentBot = (p: ConnectorProviderId, agentId: string) => this.bots.getAgentBot(p, agentId)
  listBots = (p?: ConnectorProviderId) => this.bots.listBots(p)
  upsertBot: ConnectorBotRepository['upsertBot'] = (...a) => this.bots.upsertBot(...a)
  updateBotState: ConnectorBotRepository['updateBotState'] = (...a) =>
    this.bots.updateBotState(...a)
  deleteBot = (id: string) => this.bots.deleteBot(id)

  canSelectWooDirectOwner(
    provider: ConnectorProviderId,
    owner: WooDirectOwner,
    options?: { ignoreBotEnabled?: boolean }
  ): boolean {
    const bot = this.getGlobalBot(provider)
    if (
      !bot ||
      (!options?.ignoreBotEnabled && !bot.enabled) ||
      bot.id !== owner.botId ||
      bot.externalAppId !== owner.appId
    )
      return false
    const { enabled, allowlist } = this.ensureProvider(provider)
    return (
      enabled &&
      allowlist.some(
        (entry) =>
          entry.id === owner.id &&
          entry.idType === owner.idType &&
          isVerifiedWooBotAccount(entry, bot.externalAppId)
      )
    )
  }

  createBinding: ConnectorBindingRepository['createBinding'] = (...a) =>
    this.bindings.createBinding(...a)
  getBindingById = (id: string) => this.bindings.getBindingById(id)
  getBindingByChatId = (p: ConnectorProviderId, chatId: string) =>
    this.bindings.getBindingByChatId(p, chatId)
  getProjectBinding = (p: ConnectorProviderId, projectId: string) =>
    this.bindings.getProjectBinding(p, projectId)
  getThreadBinding = (p: ConnectorProviderId, threadId: string) =>
    this.bindings.getThreadBinding(p, threadId)
  listBindings = (p?: ConnectorProviderId) => this.bindings.listBindings(p)
  listProjectRelatedBindings = (projectId: string) =>
    this.bindings.listProjectRelatedBindings(projectId)
  updateBindingStatus: ConnectorBindingRepository['updateBindingStatus'] = (...a) =>
    this.bindings.updateBindingStatus(...a)
  markBindingPauseNotified: ConnectorBindingRepository['markBindingPauseNotified'] = (...a) =>
    this.bindings.markBindingPauseNotified(...a)
  updateBindingGroupName: ConnectorBindingRepository['updateBindingGroupName'] = (...a) =>
    this.bindings.updateBindingGroupName(...a)
  deleteBinding = (id: string) => this.bindings.deleteBinding(id)

  getThreadLinkByExternalKey: ConnectorBindingRepository['getThreadLinkByExternalKey'] = (...a) =>
    this.bindings.getThreadLinkByExternalKey(...a)
  getThreadLinkByThreadId: ConnectorBindingRepository['getThreadLinkByThreadId'] = (...a) =>
    this.bindings.getThreadLinkByThreadId(...a)
  listActiveTopicLinkedThreadIds = (p: ConnectorProviderId) =>
    this.bindings.listActiveTopicLinkedThreadIds(p)
  upsertThreadLink: ConnectorBindingRepository['upsertThreadLink'] = (...a) =>
    this.bindings.upsertThreadLink(...a)
  updateThreadLinkLastAgent: ConnectorBindingRepository['updateThreadLinkLastAgent'] = (...a) =>
    this.bindings.updateThreadLinkLastAgent(...a)
  tryRecordInboundDedup: ConnectorBindingRepository['tryRecordInboundDedup'] = (...a) =>
    this.bindings.tryRecordInboundDedup(...a)
  recordOutboundMessage: ConnectorBindingRepository['recordOutboundMessage'] = (...a) =>
    this.bindings.recordOutboundMessage(...a)
  hasOutboundMessage: ConnectorBindingRepository['hasOutboundMessage'] = (...a) =>
    this.bindings.hasOutboundMessage(...a)
  pruneOldRecords = (now = Date.now()) => {
    this.bindings.pruneOldRecords(now)
    this.native.prune(now)
  }

  getProviderOverview(provider: ConnectorProviderId): ConnectorProviderOverview {
    const state = this.bots.ensureProvider(provider)
    const bots = this.bots.listBots(provider)
    const includeOptional = state.settings.mentionFreeGroupReplies
    const defaultBotRecord = bots.find((b) => b.scope === 'global') ?? null
    const agentBots = bots
      .filter((b) => b.scope === 'agent')
      .map((b) => toBotSummary(b, includeOptional))
    const bindings = this.bindings.listBindings(provider).map(toPublicBinding)
    const topicLinkedThreadIds = this.bindings.listActiveTopicLinkedThreadIds(provider)

    return {
      provider,
      enabled: state.enabled,
      allowlist: state.allowlist,
      settings: state.settings,
      defaultBot: defaultBotRecord ? toBotSummary(defaultBotRecord, includeOptional) : null,
      agentBots,
      bindings,
      topicLinkedThreadIds,
      nativeGroupGrants: this.nativeAccess.listGrants(provider, Date.now()),
      nativeGroupAccessRequests: this.nativeAccess.listRequests(provider, Date.now()),
      nativeGroupToolApprovals: [...this.nativeApprovals.values()]
        .map(({ summary }) => summary)
        .filter((item) => item.provider === provider)
    }
  }
}
