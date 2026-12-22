import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import {
  buildMockInboundRawMessage,
  readHttpBody,
  waitOrWake,
  wakeAllWaiters,
  writeMockForcedError,
  writeMockJson,
  type MockCdnAsset,
  type MockForcedError,
  type MockIlinkServer,
  type MockOutboundRecord,
  type MockQrTransition,
  type MockRequestRecord,
  type MockTypingRecord
} from './mock-ilink-inbound-builder.js'

export type {
  MockForcedError,
  MockIlinkServer,
  MockOutboundRecord,
  MockQrTransition,
  MockRequestRecord,
  MockTypingRecord
}

export async function startMockIlinkServer(
  options: { readonly port?: number; readonly host?: string; readonly pollHoldMs?: number } = {}
): Promise<MockIlinkServer> {
  const host = options.host ?? '127.0.0.1'
  const pollHoldMs = options.pollHoldMs ?? 500

  let qrCounter = 0
  let msgIdSeq = 9_007_199_254_740_993n
  let cursorSeq = 0
  let boundPort = 0

  let qrQueue: MockQrTransition[] = []
  let expectedVerifyCode: string | null = null
  let pendingAfterVerify: MockQrTransition | null = null
  let inboundQueue: string[] = []
  let forcedError: MockForcedError | null = null
  const cdnAssets = new Map<string, MockCdnAsset>()

  const outbound: MockOutboundRecord[] = []
  const typing: MockTypingRecord[] = []
  const notifyEvents: Array<{ readonly kind: 'start' | 'stop'; readonly at: number }> = []
  const requests: MockRequestRecord[] = []
  const qrWaiters = new Set<() => void>()
  const updateWaiters = new Set<() => void>()

  const consumeForcedError = (
    endpoint: 'getupdates' | 'sendmessage' | 'getconfig'
  ): MockForcedError | null => {
    if (!forcedError || (forcedError.endpoint !== 'all' && forcedError.endpoint !== endpoint)) {
      return null
    }
    const err = forcedError
    if (err.once) forcedError = null
    return err
  }

  const resetState = () => {
    qrQueue = []
    expectedVerifyCode = null
    pendingAfterVerify = null
    inboundQueue = []
    forcedError = null
    outbound.length = 0
    typing.length = 0
    notifyEvents.length = 0
    requests.length = 0
    cdnAssets.clear()
  }

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET'
      const parsedUrl = new URL(req.url ?? '/', `http://${host}:${boundPort || 80}`)
      const pathname = parsedUrl.pathname
      const rawBody = method === 'POST' || method === 'PUT' ? await readHttpBody(req) : ''
      let jsonBody: Record<string, unknown> | undefined
      if (rawBody.trim()) {
        try {
          jsonBody = JSON.parse(rawBody) as Record<string, unknown>
        } catch {
          jsonBody = undefined
        }
      }

      if (!pathname.startsWith('/_mock/') && !pathname.startsWith('/cdn/')) {
        requests.push({
          method,
          url: req.url ?? '/',
          headers: { ...req.headers },
          ...(jsonBody !== undefined ? { body: jsonBody } : {})
        })
      }

      if (pathname === '/_mock/reset' && method === 'POST') {
        resetState()
        writeMockJson(res, 200, { ok: true })
        return
      }
      if (pathname === '/_mock/qr-transition' && method === 'POST') {
        const transition = (jsonBody ?? {}) as unknown as MockQrTransition
        if (transition.status) {
          qrQueue.push(transition)
          wakeAllWaiters(qrWaiters)
        }
        writeMockJson(res, 200, { ok: true, queued: qrQueue.length })
        return
      }
      if (pathname === '/_mock/inbound' && method === 'POST') {
        const body = jsonBody ?? {}
        const msgId = String(body['message_id'] ?? ++msgIdSeq)
        inboundQueue.push(buildMockInboundRawMessage(body, msgId, cdnAssets))
        wakeAllWaiters(updateWaiters)
        writeMockJson(res, 200, { ok: true, messageId: msgId })
        return
      }
      if (pathname === '/_mock/force-error' && method === 'POST') {
        forcedError = (jsonBody ?? null) as unknown as MockForcedError | null
        wakeAllWaiters(updateWaiters)
        writeMockJson(res, 200, { ok: true })
        return
      }
      if (pathname === '/_mock/clear-error' && method === 'POST') {
        forcedError = null
        writeMockJson(res, 200, { ok: true })
        return
      }
      if (pathname === '/_mock/outbound-log' && method === 'GET') {
        writeMockJson(res, 200, { outbound, typing, notifyEvents, requests })
        return
      }

      if (pathname === '/cdn/download' && method === 'GET') {
        const asset = cdnAssets.get(parsedUrl.searchParams.get('encrypted_query_param') ?? '')
        if (!asset) {
          res.writeHead(404)
          res.end('Not found')
          return
        }
        res.writeHead(200, {
          'Content-Type': asset.contentType,
          'Content-Length': String(asset.payload.byteLength)
        })
        res.end(asset.payload)
        return
      }

      if (pathname === '/ilink/bot/get_bot_qrcode' && method === 'POST') {
        const qrId = `mock-qr-${++qrCounter}`
        writeMockJson(res, 200, {
          ret: 0,
          qrcode: qrId,
          qrcode_img_content: `https://weixin.qq.com/x/${qrId}`
        })
        return
      }

      if (pathname === '/ilink/bot/get_qrcode_status' && method === 'GET') {
        const providedPin = parsedUrl.searchParams.get('verify_code')
        if (expectedVerifyCode && providedPin !== null) {
          if (providedPin === expectedVerifyCode) {
            const next = pendingAfterVerify ?? {
              status: 'confirmed',
              bot_token: 'mock-bot-token-verified',
              ilink_bot_id: 'mock_bot_001@im.bot',
              ilink_user_id: 'owner_mock@im.wechat',
              baseurl: `http://${host}:${boundPort}`
            }
            expectedVerifyCode = null
            pendingAfterVerify = null
            writeMockJson(res, 200, { ret: 0, ...next })
            return
          }
          writeMockJson(res, 200, { ret: 0, status: 'need_verifycode' })
          return
        }

        if (qrQueue.length === 0) await waitOrWake(qrWaiters, pollHoldMs, req)
        const next = qrQueue.shift()
        if (!next) {
          writeMockJson(res, 200, { ret: 0, status: 'wait' })
          return
        }
        if (next.status.includes('need_verifycode') && next.expectedVerifyCode) {
          expectedVerifyCode = next.expectedVerifyCode
          pendingAfterVerify = {
            status: 'confirmed',
            bot_token: next.bot_token ?? 'mock-bot-token-verified',
            ilink_bot_id: next.ilink_bot_id ?? 'mock_bot_001@im.bot',
            ilink_user_id: next.ilink_user_id ?? 'owner_mock@im.wechat',
            baseurl: next.baseurl ?? `http://${host}:${boundPort}`
          }
        }
        const payload: Record<string, unknown> = { ret: 0, status: next.status }
        if (next.redirect_host) payload['redirect_host'] = next.redirect_host
        if (next.status === 'confirmed') {
          payload['bot_token'] = next.bot_token ?? 'mock-bot-token-123456'
          payload['ilink_bot_id'] = next.ilink_bot_id ?? 'mock_bot_001@im.bot'
          payload['ilink_user_id'] = next.ilink_user_id ?? 'owner_mock@im.wechat'
          payload['baseurl'] = next.baseurl ?? `http://${host}:${boundPort}`
        }
        writeMockJson(res, 200, payload)
        return
      }

      if (pathname === '/ilink/bot/msg/notifystart' && method === 'POST') {
        notifyEvents.push({ kind: 'start', at: Date.now() })
        writeMockJson(res, 200, { ret: 0 })
        return
      }
      if (pathname === '/ilink/bot/msg/notifystop' && method === 'POST') {
        notifyEvents.push({ kind: 'stop', at: Date.now() })
        writeMockJson(res, 200, { ret: 0 })
        return
      }

      if (pathname === '/ilink/bot/getupdates' && method === 'POST') {
        const immediateErr = consumeForcedError('getupdates')
        if (immediateErr) return writeMockForcedError(res, immediateErr)
        if (inboundQueue.length === 0) await waitOrWake(updateWaiters, pollHoldMs, req)
        const afterErr = consumeForcedError('getupdates')
        if (afterErr) return writeMockForcedError(res, afterErr)

        const batch = inboundQueue.splice(0, inboundQueue.length)
        const nextCursor = batch.length > 0 ? `cursor_${++cursorSeq}` : ''
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(
          `{"ret":0,"errcode":0,"msgs":[${batch.join(',')}],"get_updates_buf":${JSON.stringify(nextCursor)},"longpolling_timeout_ms":${Math.max(1500, pollHoldMs * 3)}}`
        )
        return
      }

      if (pathname === '/ilink/bot/sendmessage' && method === 'POST') {
        const err = consumeForcedError('sendmessage')
        if (err) return writeMockForcedError(res, err)
        const outMsgId = String(++msgIdSeq)
        outbound.push({
          receivedAt: Date.now(),
          headers: { ...req.headers },
          body: jsonBody ?? {},
          messageId: outMsgId
        })
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(`{"ret":0,"errcode":0,"message_id":${outMsgId}}`)
        return
      }

      if (pathname === '/ilink/bot/getconfig' && method === 'POST') {
        const err = consumeForcedError('getconfig')
        if (err) return writeMockForcedError(res, err)
        writeMockJson(res, 200, { ret: 0, typing_ticket: 'mock-typing-ticket-001' })
        return
      }

      if (pathname === '/ilink/bot/sendtyping' && method === 'POST') {
        const body = jsonBody ?? {}
        typing.push({
          receivedAt: Date.now(),
          status: Number(body['status'] ?? 0),
          typingTicket: String(body['typing_ticket'] ?? ''),
          ilinkUserId: String(body['ilink_user_id'] ?? '')
        })
        writeMockJson(res, 200, { ret: 0 })
        return
      }

      writeMockJson(res, 404, { error: `Unknown mock endpoint: ${method} ${pathname}` })
    } catch (error) {
      if (!res.headersSent) {
        writeMockJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }
  })

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('listening', () => resolveReady())
    server.once('error', (error) => rejectReady(error))
    server.listen(options.port ?? 0, host)
  })

  boundPort = (server.address() as AddressInfo).port
  const baseUrl = `http://${host}:${boundPort}`
  const cdnBaseUrl = `${baseUrl}/cdn`

  return {
    port: boundPort,
    baseUrl,
    cdnBaseUrl,
    outbound,
    typing,
    notifyEvents,
    requests,
    pushQrTransition(transition) {
      qrQueue.push(transition)
      wakeAllWaiters(qrWaiters)
    },
    pushInboundMessage(rawJsonMessage) {
      inboundQueue.push(rawJsonMessage)
      wakeAllWaiters(updateWaiters)
    },
    registerCdnAsset(key, payload, contentType = 'application/octet-stream') {
      cdnAssets.set(key, { payload, contentType })
      return `${cdnBaseUrl}/download?encrypted_query_param=${encodeURIComponent(key)}`
    },
    setForcedError(error) {
      forcedError = error
      wakeAllWaiters(updateWaiters)
    },
    reset: resetState,
    async close() {
      wakeAllWaiters(qrWaiters)
      wakeAllWaiters(updateWaiters)
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    }
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const portIdx = process.argv.indexOf('--port')
  const rawPort = portIdx >= 0 ? process.argv[portIdx + 1] : process.env['PORT']
  const port = rawPort ? Number.parseInt(rawPort, 10) : 19876
  void startMockIlinkServer({ port }).then((mock) => {
    console.log(
      JSON.stringify({
        ready: true,
        baseUrl: mock.baseUrl,
        cdnBaseUrl: mock.cdnBaseUrl,
        port: mock.port
      })
    )
    const shutdown = () => void mock.close().finally(() => process.exit(0))
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  })
}
