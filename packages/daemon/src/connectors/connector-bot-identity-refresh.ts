import type { BotCredentials, ConnectorProviderAdapter } from '@cowoo/connector'
import type { ConnectorProviderId } from '@cowoo/shared'
import type { ConnectorBotRecord, ConnectorRepository } from './connector-repository.js'

const BOT_IDENTITY_REFRESH_COOLDOWN_MS = 60_000

export class ConnectorBotIdentityRefresh {
  private readonly attemptedAt = new Map<string, number>()
  private readonly inFlight = new Set<string>()
  private disposed = false

  constructor(
    private readonly deps: {
      readonly connectorRepo: ConnectorRepository
      readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | undefined
      readonly getCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
      readonly onUpdated: (provider: ConnectorProviderId) => void
      readonly now?: () => number
    }
  ) {}

  refresh(provider: ConnectorProviderId, bots: readonly ConnectorBotRecord[]): void {
    if (this.disposed) return
    const adapter = this.deps.getAdapter(provider)
    if (!adapter) return
    const now = this.deps.now?.() ?? Date.now()
    for (const [id, time] of this.attemptedAt) {
      if (now - time >= BOT_IDENTITY_REFRESH_COOLDOWN_MS) this.attemptedAt.delete(id)
    }

    for (const bot of bots) {
      if (!bot.enabled || this.attemptedAt.has(bot.id) || this.inFlight.has(bot.id)) continue
      this.attemptedAt.set(bot.id, now)
      this.inFlight.add(bot.id)
      void this.refreshBot(adapter, bot)
    }
  }

  dispose(): void {
    this.disposed = true
    this.attemptedAt.clear()
  }

  private async refreshBot(adapter: ConnectorProviderAdapter, bot: ConnectorBotRecord) {
    const { connectorRepo, getCredentials, onUpdated } = this.deps
    try {
      const credentials = await getCredentials(bot)
      if (!credentials || this.disposed) return
      const identity = await adapter.fetchBotIdentity(credentials)
      if (this.disposed) return

      const current = connectorRepo.getBotById(bot.id)
      if (
        !current?.enabled ||
        current.externalAppId !== bot.externalAppId ||
        current.domain !== bot.domain ||
        current.secretCiphertext !== bot.secretCiphertext ||
        current.botName !== bot.botName ||
        current.botOpenId !== bot.botOpenId ||
        !connectorRepo.ensureProvider(bot.provider).enabled
      )
        return

      const botName = identity.botName ?? current.botName
      const botOpenId = identity.botOpenId ?? current.botOpenId
      if (botName !== current.botName || botOpenId !== current.botOpenId) {
        connectorRepo.updateBotState(bot.id, { botName, botOpenId })
        onUpdated(bot.provider)
      }
    } catch {
      // Discovery is best-effort, so the stored identity remains usable on failure.
    } finally {
      this.inFlight.delete(bot.id)
    }
  }
}
