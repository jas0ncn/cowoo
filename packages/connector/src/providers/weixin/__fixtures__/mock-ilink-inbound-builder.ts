import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { encryptWeixinMedia } from '../weixin-media-crypto.js'

export interface MockCdnAsset {
  readonly payload: Buffer
  readonly contentType: string
}

export interface MockQrTransition {
  readonly status: string
  readonly redirect_host?: string
  readonly expectedVerifyCode?: string
  readonly bot_token?: string
  readonly ilink_bot_id?: string
  readonly ilink_user_id?: string
  readonly baseurl?: string
}

export interface MockForcedError {
  readonly endpoint: 'getupdates' | 'sendmessage' | 'getconfig' | 'all'
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly httpStatus?: number
  readonly once?: boolean
}

export interface MockOutboundRecord {
  readonly receivedAt: number
  readonly headers: Record<string, string | string[] | undefined>
  readonly body: Record<string, unknown>
  readonly messageId: string
}

export interface MockTypingRecord {
  readonly receivedAt: number
  readonly status: number
  readonly typingTicket: string
  readonly ilinkUserId: string
}

export interface MockRequestRecord {
  readonly method: string
  readonly url: string
  readonly headers: Record<string, string | string[] | undefined>
  readonly body?: unknown
}

export interface MockIlinkServer {
  readonly port: number
  readonly baseUrl: string
  readonly cdnBaseUrl: string
  readonly outbound: MockOutboundRecord[]
  readonly typing: MockTypingRecord[]
  readonly notifyEvents: Array<{ readonly kind: 'start' | 'stop'; readonly at: number }>
  readonly requests: MockRequestRecord[]
  pushQrTransition(transition: MockQrTransition): void
  pushInboundMessage(rawJsonMessage: string): void
  registerCdnAsset(key: string, payload: Buffer, contentType?: string): string
  setForcedError(error: MockForcedError | null): void
  reset(): void
  close(): Promise<void>
}

export async function readHttpBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function writeMockJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export function writeMockForcedError(res: ServerResponse, err: MockForcedError): void {
  if (err.httpStatus) {
    writeMockJson(res, err.httpStatus, { error: err.errmsg ?? 'Forced HTTP error' })
    return
  }
  writeMockJson(res, 200, {
    ret: err.ret ?? 0,
    errcode: err.errcode ?? 0,
    errmsg: err.errmsg ?? 'Forced error'
  })
}

export function wakeAllWaiters(set: Set<() => void>): void {
  for (const fn of set) fn()
  set.clear()
}

export function waitOrWake(
  waiters: Set<() => void>,
  ms: number,
  req: IncomingMessage
): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      waiters.delete(done)
      req.off('close', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    waiters.add(done)
    req.once('close', done)
  })
}

export function buildMockInboundRawMessage(
  body: Record<string, unknown>,
  msgId: string,
  cdnAssets: Map<string, MockCdnAsset>
): string {
  if (typeof body['rawMessage'] === 'string') {
    return body['rawMessage']
  }

  const fromUser = String(body['from_user_id'] ?? 'owner_mock@im.wechat')
  const contextToken = String(body['context_token'] ?? `ctx_${Date.now()}`)
  const items: unknown[] = []

  if (typeof body['text'] === 'string') {
    const textItem: Record<string, unknown> = { type: 1, text_item: { text: body['text'] } }
    if (body['ref_msg']) textItem['ref_msg'] = body['ref_msg']
    items.push(textItem)
  }
  if (typeof body['voiceText'] === 'string') {
    items.push({ type: 3, voice_item: { text: body['voiceText'] } })
  }
  if (body['voiceEmpty'] === true) {
    items.push({ type: 3, voice_item: { text: '' } })
  }
  if (body['image'] && typeof body['image'] === 'object') {
    const img = body['image'] as Record<string, unknown>
    const rawBytes = Buffer.from(String(img['contentBase64'] ?? ''), 'base64')
    const mode = String(img['mode'] ?? 'imageAesKeyHex')
    const key = randomBytes(16)
    const assetKey = `img_${randomBytes(6).toString('hex')}`
    if (mode === 'plaintext') {
      cdnAssets.set(assetKey, { payload: rawBytes, contentType: 'image/png' })
      items.push({ type: 2, image_item: { media: { encrypt_query_param: assetKey } } })
    } else {
      cdnAssets.set(assetKey, {
        payload: encryptWeixinMedia(rawBytes, key),
        contentType: 'application/octet-stream'
      })
      items.push(
        mode === 'mediaRaw16'
          ? {
              type: 2,
              image_item: {
                media: { encrypt_query_param: assetKey, aes_key: key.toString('base64') }
              }
            }
          : {
              type: 2,
              image_item: {
                aeskey: key.toString('hex'),
                media: { encrypt_query_param: assetKey }
              }
            }
      )
    }
  }
  if (body['file'] && typeof body['file'] === 'object') {
    const file = body['file'] as Record<string, unknown>
    const rawBytes = Buffer.from(String(file['contentBase64'] ?? ''), 'base64')
    const fileName = String(file['fileName'] ?? 'document.txt')
    const key = randomBytes(16)
    const assetKey = `file_${randomBytes(6).toString('hex')}`
    cdnAssets.set(assetKey, {
      payload: encryptWeixinMedia(rawBytes, key),
      contentType: 'application/octet-stream'
    })
    items.push({
      type: 4,
      file_item: {
        file_name: fileName,
        len: String(rawBytes.byteLength),
        media: {
          encrypt_query_param: assetKey,
          aes_key: Buffer.from(key.toString('hex'), 'utf8').toString('base64')
        }
      }
    })
  }

  return `{"message_id":${msgId},"from_user_id":${JSON.stringify(fromUser)},"create_time_ms":${Date.now()},"message_type":1,"context_token":${JSON.stringify(contextToken)},"item_list":${JSON.stringify(items)}}`
}
