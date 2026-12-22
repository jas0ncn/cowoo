import type { DaemonWsEvent } from '@cowoo/shared'
import type { Hono } from 'hono'
import { registerConnectorRoutes } from '../server/daemon-connector-routes.js'
import { registerWeixinConnectorRoutes } from '../server/daemon-weixin-routes.js'
import { ConnectorManager, type ConnectorManagerDeps } from './connector-manager.js'
import { WeixinConnectorManager } from './weixin/weixin-connector-manager.js'

export interface ConnectorSubsystems {
  readonly connectorManager: ConnectorManager
  readonly weixinManager: WeixinConnectorManager
  registerRoutes(app: Hono): void
  handleDaemonEvent(event: DaemonWsEvent): void
  start(): void
  dispose(): Promise<void>
}

export function createConnectorSubsystems(deps: ConnectorManagerDeps): ConnectorSubsystems {
  const connectorManager = new ConnectorManager(deps)
  const weixinManager = new WeixinConnectorManager({
    ...deps,
    secretStore: connectorManager.secretStore
  })

  return {
    connectorManager,
    weixinManager,
    registerRoutes(app) {
      registerWeixinConnectorRoutes(app, weixinManager)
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
      connectorManager.handleDaemonEvent(event)
      weixinManager.handleDaemonEvent(event)
    },
    start() {
      connectorManager.start()
      weixinManager.start()
    },
    async dispose() {
      connectorManager.dispose()
      await weixinManager.dispose()
    }
  }
}
