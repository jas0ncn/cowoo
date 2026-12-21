import { describe, expect, it } from 'vitest'
import {
  ILINK_APP_ID,
  ILINK_CLIENT_VERSION_UINT32,
  WeixinApiError,
  WeixinHttpClient,
  isWeixinContextExpiredError,
  isWeixinStaleTokenError
} from './weixin-http-client.js'

interface CapturedFetchCall {
  readonly url: string
  readonly init?: RequestInit
}

function createFakeFetch(handler: (call: CapturedFetchCall) => { status?: number; body: string }): {
  readonly fetchImpl: typeof fetch
  readonly calls: CapturedFetchCall[]
} {
  const calls: CapturedFetchCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const call: CapturedFetchCall = { url, init }
    calls.push(call)
    const res = handler(call)
    return new Response(res.body, {
      status: res.status ?? 200,
      headers: { 'Content-Type': 'application/json' }
    })
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('WeixinHttpClient protocol matrix', () => {
  it('enforces exact header matrix for get_qrcode_status (zero auth headers, no Content-Length)', async () => {
    const { fetchImpl, calls } = createFakeFetch(() => ({ body: '{"ret":0,"status":"wait"}' }))
    const client = new WeixinHttpClient({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      cowooVersion: '0.17.0',
      fetchImpl
    })

    await client.getQrCodeStatus({ qrcode: 'qr_abc', verifyCode: '123456' })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(
      'https://ilinkai.weixin.qq.com/ilink/bot/get_qrcode_status?qrcode=qr_abc&verify_code=123456'
    )
    const headers = calls[0]?.init?.headers as Record<string, string>
    expect(headers['iLink-App-Id']).toBe(ILINK_APP_ID)
    expect(headers['iLink-App-ClientVersion']).toBe('132106')
    expect(ILINK_CLIENT_VERSION_UINT32).toBe('132106')
    expect(headers['Authorization']).toBeUndefined()
    expect(headers['AuthorizationType']).toBeUndefined()
    expect(headers['X-WECHAT-UIN']).toBeUndefined()
    expect(headers['Content-Length']).toBeUndefined()
    expect(headers['content-length']).toBeUndefined()
  })

  it('sends get_bot_qrcode with AuthorizationType & random X-WECHAT-UIN, without Authorization or base_info', async () => {
    const { fetchImpl, calls } = createFakeFetch(() => ({
      body: '{"ret":0,"qrcode":"q1","qrcode_img_content":"https://weixin.qq.com/x/q1"}'
    }))
    const client = new WeixinHttpClient({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      cowooVersion: '0.17.0',
      fetchImpl
    })

    await client.getBotQrCode(['tok1', 'tok2'])
    await client.getBotQrCode(['tok1'])

    const h1 = calls[0]?.init?.headers as Record<string, string>
    const h2 = calls[1]?.init?.headers as Record<string, string>
    expect(h1['AuthorizationType']).toBe('ilink_bot_token')
    expect(h1['Authorization']).toBeUndefined()
    expect(h1['Content-Length']).toBeUndefined()
    expect(h1['X-WECHAT-UIN']).toBeTruthy()
    // Base64 of decimal uint32 ASCII string
    expect(Buffer.from(h1['X-WECHAT-UIN']!, 'base64').toString('utf8')).toMatch(/^\d+$/)
    expect(h1['X-WECHAT-UIN']).not.toBe(h2['X-WECHAT-UIN'])

    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>
    expect(body).toEqual({ local_token_list: ['tok1', 'tok2'] })
    expect(body['base_info']).toBeUndefined()
  })

  it('sends authenticated POSTs with Bearer token, 2.4.10/cowoo-<ver> channel_version, and no Content-Length', async () => {
    const { fetchImpl, calls } = createFakeFetch(() => ({
      body: '{"ret":0,"message_id":9007199254740999}'
    }))
    const client = new WeixinHttpClient({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      cowooVersion: '0.17.0',
      fetchImpl
    })

    const res = await client.sendMessage({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      botToken: 'secret-token',
      request: {
        msg: {
          from_user_id: '',
          to_user_id: 'owner@im.wechat',
          client_id: 'cid-1',
          message_type: 2,
          message_state: 2,
          context_token: 'ctx-1',
          item_list: [{ type: 1, text_item: { text: 'hello' } }]
        }
      }
    })

    expect(res.message_id).toBe('9007199254740999')
    const headers = calls[0]?.init?.headers as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer secret-token')
    expect(headers['AuthorizationType']).toBe('ilink_bot_token')
    expect(headers['Content-Length']).toBeUndefined()

    const body = JSON.parse(String(calls[0]?.init?.body)) as {
      base_info: { channel_version: string; bot_agent: string }
    }
    expect(body.base_info.channel_version).toBe('2.4.10/cowoo-0.17.0')
    expect(body.base_info.bot_agent).toBe('Cowoo/0.17.0')
  })

  it('classifies -14 stale token and -2 context expired errors accurately', () => {
    const stale = new WeixinApiError('stale', { ret: -14 })
    const staleErrcode = new WeixinApiError('stale', { errcode: -14 })
    const expired = new WeixinApiError('expired', { ret: -2 })

    expect(isWeixinStaleTokenError(stale)).toBe(true)
    expect(isWeixinStaleTokenError(staleErrcode)).toBe(true)
    expect(isWeixinStaleTokenError(expired)).toBe(false)
    expect(isWeixinContextExpiredError(expired)).toBe(true)
    expect(isWeixinContextExpiredError(stale)).toBe(false)
  })
})
