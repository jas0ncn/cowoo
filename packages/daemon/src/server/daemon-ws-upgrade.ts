import { diagnosticErrorCode, type DaemonWsEvent } from '@cowoo/shared'
import type { Server } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import type { DaemonLogWriter } from './daemon-log.js'

export function attachDaemonWebSocketUpgrade(options: {
  readonly server: Server
  readonly host: string
  readonly clients: Set<WebSocket>
  readonly authorizeToken: (provided: string) => boolean
  readonly log?: DaemonLogWriter
}): void {
  // Desktop clients only subscribe to events. Limit unsolicited inbound data.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
  wss.on('error', (error) => {
    options.log?.({ event: 'websocket_failed', side: 'server', code: diagnosticErrorCode(error) })
  })

  options.server.on('upgrade', (req, socket, head) => {
    const url = URL.parse(req.url ?? '/', `http://${options.host}`)
    const queryToken = url?.searchParams.get('token') ?? ''
    if (url?.pathname !== '/ws' || !options.authorizeToken(queryToken)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      options.clients.add(ws)
      ws.on('close', () => options.clients.delete(ws))
      ws.on('error', (error) => {
        options.log?.({
          event: 'websocket_failed',
          side: 'client',
          code: diagnosticErrorCode(error)
        })
      })
      const ready: DaemonWsEvent = { kind: 'daemon_ready', version: '0.0.1' }
      ws.send(JSON.stringify(ready))
    })
  })
}

const MAX_PENDING_BYTES = 8 * 1024 * 1024

export function broadcastDaemonEvent(clients: ReadonlySet<WebSocket>, event: DaemonWsEvent): void {
  let payload: string | undefined
  let bytes: number | undefined
  for (const client of clients) {
    if (client.readyState !== client.OPEN) continue
    payload ??= JSON.stringify(event)
    const queued = client.bufferedAmount
    // A reconnect resyncs history. Dropping individual deltas would corrupt a live turn.
    if (queued > 0 && queued + (bytes ??= Buffer.byteLength(payload)) > MAX_PENDING_BYTES) {
      client.terminate()
      continue
    }
    try {
      client.send(payload)
    } catch {
      // Force this client to resync without dropping the event for other subscribers.
      client.terminate()
    }
  }
}
