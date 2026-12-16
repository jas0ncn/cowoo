import type {
  BotCredentials,
  ConnectorProviderAdapter,
  ConnectorStreamHandle,
  NormalizedInboundMessage
} from '@cowoo/connector'
import type { ConnectorProviderId } from '@cowoo/shared'
import type { ConnectorBotRecord, ConnectorRepository } from './connector-repository.js'

export class ConnectorStreamPool {
  private readonly streams = new Map<string, ConnectorStreamHandle>()

  constructor(
    private readonly deps: {
      readonly connectorRepo: ConnectorRepository
      readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
      readonly decryptBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
      readonly onMessage: (message: NormalizedInboundMessage) => Promise<void>
      readonly broadcastOverview: (provider: ConnectorProviderId) => void
    }
  ) {}

  async connect(botId: string): Promise<void> {
    const bot = this.deps.connectorRepo.getBotById(botId)
    if (!bot || !bot.enabled) return
    this.disconnect(botId)

    const adapter = this.deps.getAdapter(bot.provider)
    const creds = await this.deps.decryptBotCredentials(bot)
    if (!adapter || !creds) {
      this.deps.connectorRepo.updateBotState(bot.id, {
        status: 'error',
        lastError: 'Unable to load bot credentials'
      })
      this.deps.broadcastOverview(bot.provider)
      return
    }

    try {
      const handle = await adapter.connectBotStream(bot.id, creds, {
        getBotOpenId: () => this.deps.connectorRepo.getBotById(bot.id)?.botOpenId,
        onMessage: (message) => this.deps.onMessage(message),
        onStatusChange: (status, errorMessage) => {
          this.deps.connectorRepo.updateBotState(bot.id, {
            status,
            lastError: errorMessage ?? null
          })
          this.deps.broadcastOverview(bot.provider)
        }
      })
      this.streams.set(bot.id, handle)
    } catch (error) {
      this.deps.connectorRepo.updateBotState(bot.id, {
        status: 'error',
        lastError: error instanceof Error ? error.message : String(error)
      })
      this.deps.broadcastOverview(bot.provider)
    }
  }

  disconnect(botId: string): void {
    const existing = this.streams.get(botId)
    if (!existing) return
    this.streams.delete(botId)
    existing.close()
  }

  closeAll(): void {
    for (const handle of this.streams.values()) handle.close()
    this.streams.clear()
  }
}
