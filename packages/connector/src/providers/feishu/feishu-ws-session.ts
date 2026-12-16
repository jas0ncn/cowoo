import * as LarkSdk from '@larksuiteoapi/node-sdk'
import type {
  BotCredentials,
  ConnectorStreamHandle,
  ConnectorStreamHandlers
} from '../../connector-provider-adapter.js'
import { normalizeFeishuMessageEvent, type FeishuRawMessageEvent } from './feishu-inbound-parser.js'

const SILENT_LOGGER = {
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
  trace: () => undefined
}

export async function connectFeishuBotStream(
  botId: string,
  credentials: BotCredentials,
  handlers: ConnectorStreamHandlers
): Promise<ConnectorStreamHandle> {
  handlers.onStatusChange('connecting', null)

  let closed = false
  const eventDispatcher = new LarkSdk.EventDispatcher({
    logger: SILENT_LOGGER,
    loggerLevel: LarkSdk.LoggerLevel.error
  }).register({
    'im.message.receive_v1': async (data: unknown) => {
      if (closed) return
      try {
        const normalized = normalizeFeishuMessageEvent(
          botId,
          data as FeishuRawMessageEvent,
          handlers.getBotOpenId?.()
        )
        if (normalized) await handlers.onMessage(normalized)
      } catch {
        // Inbound handler errors must never crash the SDK WebSocket loop.
      }
    }
  })

  const wsClient = new LarkSdk.WSClient({
    appId: credentials.appId,
    appSecret: credentials.appSecret,
    domain: credentials.domain === 'lark' ? LarkSdk.Domain.Lark : LarkSdk.Domain.Feishu,
    autoReconnect: true,
    logger: SILENT_LOGGER,
    loggerLevel: LarkSdk.LoggerLevel.error,
    source: 'cowoo',
    handshakeTimeoutMs: 15_000,
    wsConfig: {
      pingTimeout: 30
    },
    onReady: () => {
      if (!closed) handlers.onStatusChange('connected', null)
    },
    onReconnecting: () => {
      if (!closed) handlers.onStatusChange('connecting', null)
    },
    onReconnected: () => {
      if (!closed) handlers.onStatusChange('connected', null)
    },
    onError: (err) => {
      if (!closed) {
        handlers.onStatusChange('error', err instanceof Error ? err.message : String(err))
      }
    }
  })

  await wsClient.start({ eventDispatcher })

  return {
    close(): void {
      if (closed) return
      closed = true
      try {
        wsClient.close({ force: true })
      } catch {
        // Ignore teardown errors on already-closed sockets.
      }
      handlers.onStatusChange('disconnected', null)
    }
  }
}
