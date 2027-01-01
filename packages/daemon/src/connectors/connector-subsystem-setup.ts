import type { DaemonWsEvent } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { ThreadTurnRunnerDeps } from '../coordinator/turns/thread-turn-runner-deps.js'
import { registerConnectorRoutes } from '../server/daemon-connector-routes.js'
import { registerWeixinConnectorRoutes } from '../server/daemon-weixin-routes.js'
import { registerTelegramConnectorRoutes } from '../server/daemon-telegram-routes.js'
import type { WooSessionService } from '../woo/woo-session.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { createDaemonWooRuntime } from '../server/daemon-woo-runtime.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { ConnectorManager, type ConnectorManagerDeps } from './connector-manager.js'
import { WeixinConnectorManager } from './weixin/weixin-connector-manager.js'
import {
  TelegramConnectorManager,
  type TelegramConnectorOptions
} from './telegram/telegram-connector-manager.js'
import { excludeFromLegacyConnectors } from './telegram/telegram-event-boundary.js'

export interface ConnectorSubsystems {
  readonly connectorManager: ConnectorManager
  readonly weixinManager: WeixinConnectorManager
  readonly telegramManager: TelegramConnectorManager
  registerRoutes(app: Hono): void
  handleDaemonEvent(event: DaemonWsEvent): void
  start(): void
  dispose(): Promise<void>
}

export function connectorTurnHooks(
  getConnectors: () => ConnectorSubsystems | null,
  getWoo: () => Awaited<ReturnType<typeof createDaemonWooRuntime>>
): Pick<
  ThreadTurnRunnerDeps,
  'onWooTurnFinished' | 'onTurnFinished' | 'isPrivateInquiryThread' | 'authorizeTelegramTurn'
> {
  return {
    onWooTurnFinished(messageId) {
      getWoo().onWooTurnFinished(messageId)
      getConnectors()?.telegramManager.wake()
    },
    onTurnFinished(threadId, messageId, status) {
      getWoo().privateInquiries.turnFinished(threadId, messageId, status)
      getConnectors()?.telegramManager.wake()
    },
    isPrivateInquiryThread: (threadId) => getWoo().isPrivateInquiryThread(threadId),
    authorizeTelegramTurn(request) {
      const manager = getConnectors()?.telegramManager
      if (!manager) throw new Error('Telegram turn authorization is unavailable.')
      return manager.authorizeTurn(request)
    }
  }
}

export function createConnectorSubsystems(
  deps: ConnectorManagerDeps & {
    readonly telegram?: TelegramConnectorOptions
    readonly woo: Pick<WooSessionService, 'send'>
    readonly engineSettingsStore: EngineSettingsStore
    readonly log?: DaemonLogWriter
  }
): ConnectorSubsystems {
  const connectorManager = new ConnectorManager(deps)
  const weixinManager = new WeixinConnectorManager({
    ...deps,
    secretStore: connectorManager.secretStore
  })
  const telegramManager = new TelegramConnectorManager({
    ...deps,
    ...deps.telegram,
    engineEnabled: (engine) => deps.engineSettingsStore.get(engine).enabled,
    secretStore: connectorManager.secretStore
  })

  return {
    connectorManager,
    weixinManager,
    telegramManager,
    registerRoutes(app) {
      registerWeixinConnectorRoutes(app, weixinManager)
      registerTelegramConnectorRoutes(app, telegramManager)
      registerConnectorRoutes(app, connectorManager, weixinManager, {
        db: deps.db,
        repository: deps.repository,
        requestConnectorApproval: ({ caller, title, action, detail, options }) =>
          deps.turnRunner.requestLocalApproval({
            threadId: caller.threadId,
            messageId: caller.sourceMessageId,
            agentId: caller.agentId,
            title,
            action,
            ...(detail !== undefined ? { detail } : {}),
            ...(options ? { options } : {})
          })
      })
    },
    handleDaemonEvent(event) {
      telegramManager.handleDaemonEvent(event)
      if (excludeFromLegacyConnectors(deps.db, event)) return
      connectorManager.handleDaemonEvent(event)
      weixinManager.handleDaemonEvent(event)
    },
    start() {
      connectorManager.start()
      weixinManager.start()
      telegramManager.start()
    },
    async dispose() {
      connectorManager.dispose()
      await Promise.all([weixinManager.dispose(), telegramManager.dispose()])
    }
  }
}
