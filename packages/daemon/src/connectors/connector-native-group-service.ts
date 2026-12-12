import { rm } from 'node:fs/promises'
import { threadAttachmentsDir, type CowooPaths } from '../paths/cowoo-paths.js'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import type { ConnectorIdentityCache } from './connector-identity-cache.js'
import type { ConnectorProviderId } from '@cowoo/shared'

export class ConnectorNativeGroupService {
  constructor(
    private readonly deps: Pick<
      ConnectorInboundRouterDeps,
      'connectorRepo' | 'repository' | 'getAdapter' | 'getBotCredentials'
    > & {
      readonly identityCache: ConnectorIdentityCache
      readonly broadcastOverview: (provider: ConnectorProviderId) => void
      readonly abortThread: (threadId: string) => void
      readonly disconnect: (botId: string) => void
      readonly clearThread: (threadId: string) => void
      readonly clearApproval: (id: string) => void
    }
  ) {}

  async getNativeGroupHistoryContext(threadId: string, activeBotId?: string) {
    const session = this.deps.connectorRepo.native.getSessionByThreadId(threadId)
    if (
      !session ||
      session.bot_id !== activeBotId ||
      !this.deps.connectorRepo.ensureProvider(session.provider).enabled
    )
      return null
    const bot = this.deps.connectorRepo.getBotById(session.bot_id)
    const adapter = this.deps.getAdapter(session.provider)
    const agent = this.deps.repository.getAgentById(session.agent_id)
    if (!bot?.enabled || !adapter || !agent || agent.archivedAt != null) return null
    const credentials = await this.deps.getBotCredentials(bot)
    if (!credentials) return null
    const cache = this.deps.identityCache
    const appId = bot.externalAppId
    const options = {
      knownNamesById: cache.getKnownNames(appId),
      isContactApiSkipped: (id: string) => cache.isContactApiSkipped(appId, id),
      onContactApiError: (id: string, code: number | undefined) =>
        cache.recordContactApiError(appId, id, code),
      onIdentityLearned: (id: string, name: string) => cache.learn(appId, id, name)
    }
    return { session, bot, adapter, credentials, options }
  }

  recordMissingGroupHistoryScope(botId: string, scope: string): void {
    const bot = this.deps.connectorRepo.getBotById(botId)
    if (!bot || bot.missingOptionalScopes.includes(scope)) return
    this.deps.connectorRepo.updateBotState(bot.id, {
      missingOptionalScopes: [...bot.missingOptionalScopes, scope]
    })
    this.deps.broadcastOverview(bot.provider)
  }

  stopBot(botId: string): string[] {
    this.deps.disconnect(botId)
    const ids = this.deps.connectorRepo.native.listBotThreadIds(botId)
    for (const id of ids) {
      this.deps.clearThread(id)
      this.deps.abortThread(id)
    }
    this.deps.connectorRepo.native.expireBotRequests(botId)
    for (const { summary } of this.deps.connectorRepo.nativeApprovals.values()) {
      if (summary.botId === botId) this.deps.clearApproval(summary.requestId)
    }
    return ids
  }
}

export async function removeNativeGroupAttachments(
  paths: CowooPaths,
  threadIds: readonly string[]
): Promise<void> {
  await Promise.allSettled(
    threadIds.map((id) => rm(threadAttachmentsDir(paths, id), { recursive: true, force: true }))
  )
}
