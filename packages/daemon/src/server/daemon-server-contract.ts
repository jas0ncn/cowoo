import type { DaemonWsEvent } from '@cowoo/shared'
import type { ConnectorManagerDeps } from '../connectors/connector-manager.js'
import type { TelegramConnectorOptions } from '../connectors/telegram/telegram-connector-manager.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { DaemonLogWriter } from './daemon-log.js'
import type { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'

export interface DaemonServerOptions {
  readonly cowooHome?: string
  readonly port?: number
  readonly token?: string
  readonly turnCredentials?: TurnMcpCredentials
  readonly log?: DaemonLogWriter
  readonly connectors?: Pick<ConnectorManagerDeps, 'providers' | 'secretStore'> & {
    readonly telegram?: TelegramConnectorOptions
  }
}

export interface RunningDaemon {
  readonly host: string
  readonly port: number
  readonly token: string
  readonly paths: CowooPaths
  broadcast(event: DaemonWsEvent): void
  close(): Promise<void>
}
