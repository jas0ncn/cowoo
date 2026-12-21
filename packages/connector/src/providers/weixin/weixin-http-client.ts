import { randomBytes } from 'node:crypto'
import { parseWeixinApiJson } from './weixin-json-parser.js'
import {
  WEIXIN_CONTEXT_EXPIRED_ERRCODE,
  WEIXIN_STALE_TOKEN_ERRCODE,
  type WeixinBaseInfo,
  type WeixinGetConfigResponse,
  type WeixinGetUpdatesResponse,
  type WeixinQrCodeResponse,
  type WeixinQrStatusResponse,
  type WeixinSendMessageRequest,
  type WeixinSendMessageResponse,
  type WeixinSimpleResponse
} from './weixin-types.js'

export const DEFAULT_WEIXIN_BASE_URL = 'https://ilinkai.weixin.qq.com'
export const DEFAULT_WEIXIN_CDN_BASE_URL = 'https://novac2c.cdn.weixin.qq.com/c2c'
export const DEFAULT_WEIXIN_POLL_TIMEOUT_MS = 35_000
export const DEFAULT_WEIXIN_RETRY_DELAY_MS = 1_000

export const ILINK_APP_ID = 'bot'
export const ILINK_PROTOCOL_MAJOR = 2
export const ILINK_PROTOCOL_MINOR = 4
export const ILINK_PROTOCOL_PATCH = 10
export const ILINK_PROTOCOL_VERSION = `${ILINK_PROTOCOL_MAJOR}.${ILINK_PROTOCOL_MINOR}.${ILINK_PROTOCOL_PATCH}`
export const ILINK_CLIENT_VERSION_UINT32 = String(
  ((ILINK_PROTOCOL_MAJOR & 0xff) << 16) |
    ((ILINK_PROTOCOL_MINOR & 0xff) << 8) |
    (ILINK_PROTOCOL_PATCH & 0xff)
)
export const DEFAULT_COWOO_VERSION = '0.17.0'

export interface WeixinEnvConfig {
  readonly baseUrl: string
  readonly cdnBaseUrl: string
  readonly pollTimeoutMs: number
  readonly retryDelayMs: number
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function resolveWeixinEnvConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): WeixinEnvConfig {
  const baseUrl = (env['COWOO_WEIXIN_BASE_URL']?.trim() || DEFAULT_WEIXIN_BASE_URL).replace(
    /\/+$/,
    ''
  )
  const cdnBaseUrl = (
    env['COWOO_WEIXIN_CDN_BASE_URL']?.trim() || DEFAULT_WEIXIN_CDN_BASE_URL
  ).replace(/\/+$/, '')
  return {
    baseUrl,
    cdnBaseUrl,
    pollTimeoutMs: parsePositiveIntEnv(
      env['COWOO_WEIXIN_POLL_TIMEOUT_MS'],
      DEFAULT_WEIXIN_POLL_TIMEOUT_MS
    ),
    retryDelayMs: parsePositiveIntEnv(
      env['COWOO_WEIXIN_RETRY_DELAY_MS'],
      DEFAULT_WEIXIN_RETRY_DELAY_MS
    )
  }
}

export function generateWechatUin(): string {
  const value = randomBytes(4).readUInt32BE(0)
  return Buffer.from(String(value), 'utf8').toString('base64')
}

export function buildWeixinBaseInfo(cowooVersion = DEFAULT_COWOO_VERSION): WeixinBaseInfo {
  const cleanVersion = cowooVersion.replace(/[^0-9A-Za-z._-]/g, '') || DEFAULT_COWOO_VERSION
  return {
    channel_version: `${ILINK_PROTOCOL_VERSION}/cowoo-${cleanVersion}`,
    bot_agent: `Cowoo/${cleanVersion}`.slice(0, 256)
  }
}

export class WeixinApiError extends Error {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly httpStatus?: number

  constructor(
    message: string,
    details: {
      readonly ret?: number
      readonly errcode?: number
      readonly errmsg?: string
      readonly httpStatus?: number
    } = {}
  ) {
    super(message)
    this.name = 'WeixinApiError'
    this.ret = details.ret
    this.errcode = details.errcode
    this.errmsg = details.errmsg
    this.httpStatus = details.httpStatus
  }
}

export function isWeixinStaleTokenError(error: unknown): boolean {
  if (error instanceof WeixinApiError) {
    return error.ret === WEIXIN_STALE_TOKEN_ERRCODE || error.errcode === WEIXIN_STALE_TOKEN_ERRCODE
  }
  if (error && typeof error === 'object') {
    const obj = error as { ret?: unknown; errcode?: unknown }
    return obj.ret === WEIXIN_STALE_TOKEN_ERRCODE || obj.errcode === WEIXIN_STALE_TOKEN_ERRCODE
  }
  return false
}

export function isWeixinContextExpiredError(error: unknown): boolean {
  if (error instanceof WeixinApiError) {
    return (
      error.ret === WEIXIN_CONTEXT_EXPIRED_ERRCODE ||
      error.errcode === WEIXIN_CONTEXT_EXPIRED_ERRCODE
    )
  }
  if (error && typeof error === 'object') {
    const obj = error as { ret?: unknown; errcode?: unknown }
    return (
      obj.ret === WEIXIN_CONTEXT_EXPIRED_ERRCODE || obj.errcode === WEIXIN_CONTEXT_EXPIRED_ERRCODE
    )
  }
  return false
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

function assertApiOk(
  endpoint: string,
  payload: { readonly ret?: number; readonly errcode?: number; readonly errmsg?: string },
  httpStatus: number
): void {
  const ret = typeof payload.ret === 'number' ? payload.ret : 0
  const errcode = typeof payload.errcode === 'number' ? payload.errcode : 0
  if (ret !== 0 || errcode !== 0) {
    const detail = payload.errmsg ? `: ${payload.errmsg}` : ''
    throw new WeixinApiError(
      `WeChat iLink ${endpoint} failed (ret=${ret}, errcode=${errcode})${detail}`,
      {
        ret: payload.ret,
        errcode: payload.errcode,
        errmsg: payload.errmsg,
        httpStatus
      }
    )
  }
}

export interface WeixinHttpClientOptions {
  readonly baseUrl?: string
  readonly cowooVersion?: string
  readonly fetchImpl?: typeof fetch
  readonly skRouteTag?: string
}

export class WeixinHttpClient {
  readonly defaultBaseUrl: string
  readonly baseInfo: WeixinBaseInfo
  private readonly fetchImpl: typeof fetch
  private readonly skRouteTag?: string

  constructor(options: WeixinHttpClientOptions = {}) {
    const envConfig = resolveWeixinEnvConfig()
    this.defaultBaseUrl = normalizeBaseUrl(options.baseUrl ?? envConfig.baseUrl)
    this.baseInfo = buildWeixinBaseInfo(
      options.cowooVersion ?? process.env['COWOO_DAEMON_APP_VERSION'] ?? DEFAULT_COWOO_VERSION
    )
    this.fetchImpl = options.fetchImpl ?? fetch
    this.skRouteTag = options.skRouteTag
  }

  private commonAppHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'iLink-App-Id': ILINK_APP_ID,
      'iLink-App-ClientVersion': ILINK_CLIENT_VERSION_UINT32
    }
    if (this.skRouteTag) {
      headers['SKRouteTag'] = this.skRouteTag
    }
    return headers
  }

  private botPostHeaders(botToken?: string): Record<string, string> {
    // NEVER set Content-Length manually on Node 24/undici fetch.
    const headers: Record<string, string> = {
      ...this.commonAppHeaders(),
      'Content-Type': 'application/json',
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': generateWechatUin()
    }
    if (botToken) {
      headers['Authorization'] = `Bearer ${botToken}`
    }
    return headers
  }

  private async requestJson<T extends { ret?: number; errcode?: number; errmsg?: string }>(
    endpoint: string,
    url: string,
    init: RequestInit,
    allowNonZeroRet = false
  ): Promise<T> {
    const response = await this.fetchImpl(url, init)
    const rawText = await response.text()

    if (!response.ok) {
      throw new WeixinApiError(
        `WeChat iLink ${endpoint} HTTP ${response.status}${rawText ? `: ${rawText.slice(0, 200)}` : ''}`,
        { httpStatus: response.status }
      )
    }

    const parsed = rawText.trim() ? parseWeixinApiJson<T>(rawText) : ({} as T)
    if (!allowNonZeroRet) {
      assertApiOk(endpoint, parsed, response.status)
    }
    return parsed
  }

  /**
   * POST /ilink/bot/get_bot_qrcode?bot_type=3
   * Unauthenticated (no Authorization header, no base_info in body).
   */
  async getBotQrCode(
    localTokenList: readonly string[] = [],
    signal?: AbortSignal
  ): Promise<WeixinQrCodeResponse> {
    const url = `${this.defaultBaseUrl}/ilink/bot/get_bot_qrcode?bot_type=3`
    return this.requestJson<WeixinQrCodeResponse>('get_bot_qrcode', url, {
      method: 'POST',
      headers: this.botPostHeaders(),
      body: JSON.stringify({ local_token_list: localTokenList.slice(0, 10) }),
      signal
    })
  }

  /**
   * GET /ilink/bot/get_qrcode_status?qrcode=...(&verify_code=...)
   * MUST ONLY send iLink-App-Id & iLink-App-ClientVersion (no AuthorizationType/Authorization/X-WECHAT-UIN).
   */
  async getQrCodeStatus(params: {
    readonly baseUrl?: string
    readonly qrcode: string
    readonly verifyCode?: string
    readonly signal?: AbortSignal
  }): Promise<WeixinQrStatusResponse> {
    const hostBase = normalizeBaseUrl(params.baseUrl ?? this.defaultBaseUrl)
    const query = new URLSearchParams({ qrcode: params.qrcode })
    if (params.verifyCode) {
      query.set('verify_code', params.verifyCode)
    }
    const url = `${hostBase}/ilink/bot/get_qrcode_status?${query.toString()}`
    return this.requestJson<WeixinQrStatusResponse>('get_qrcode_status', url, {
      method: 'GET',
      headers: this.commonAppHeaders(),
      signal: params.signal
    })
  }

  async notifyStart(params: {
    readonly baseUrl: string
    readonly botToken: string
    readonly signal?: AbortSignal
  }): Promise<WeixinSimpleResponse> {
    const url = `${normalizeBaseUrl(params.baseUrl)}/ilink/bot/msg/notifystart`
    return this.requestJson<WeixinSimpleResponse>('msg/notifystart', url, {
      method: 'POST',
      headers: this.botPostHeaders(params.botToken),
      body: JSON.stringify({ base_info: this.baseInfo }),
      signal: params.signal
    })
  }

  async notifyStop(params: {
    readonly baseUrl: string
    readonly botToken: string
    readonly signal?: AbortSignal
  }): Promise<WeixinSimpleResponse> {
    const url = `${normalizeBaseUrl(params.baseUrl)}/ilink/bot/msg/notifystop`
    return this.requestJson<WeixinSimpleResponse>('msg/notifystop', url, {
      method: 'POST',
      headers: this.botPostHeaders(params.botToken),
      body: JSON.stringify({ base_info: this.baseInfo }),
      signal: params.signal
    })
  }

  async getUpdates(params: {
    readonly baseUrl: string
    readonly botToken: string
    readonly getUpdatesBuf: string
    readonly signal?: AbortSignal
  }): Promise<WeixinGetUpdatesResponse> {
    const url = `${normalizeBaseUrl(params.baseUrl)}/ilink/bot/getupdates`
    // Allow non-zero ret so the caller can inspect ret/errcode (-14 vs transient).
    return this.requestJson<WeixinGetUpdatesResponse>(
      'getupdates',
      url,
      {
        method: 'POST',
        headers: this.botPostHeaders(params.botToken),
        body: JSON.stringify({
          get_updates_buf: params.getUpdatesBuf,
          base_info: this.baseInfo
        }),
        signal: params.signal
      },
      true
    )
  }

  async sendMessage(params: {
    readonly baseUrl: string
    readonly botToken: string
    readonly request: WeixinSendMessageRequest
    readonly signal?: AbortSignal
  }): Promise<WeixinSendMessageResponse> {
    const url = `${normalizeBaseUrl(params.baseUrl)}/ilink/bot/sendmessage`
    return this.requestJson<WeixinSendMessageResponse>('sendmessage', url, {
      method: 'POST',
      headers: this.botPostHeaders(params.botToken),
      body: JSON.stringify({
        ...params.request,
        base_info: this.baseInfo
      }),
      signal: params.signal
    })
  }

  async getConfig(params: {
    readonly baseUrl: string
    readonly botToken: string
    readonly ilinkUserId: string
    readonly contextToken?: string
    readonly signal?: AbortSignal
  }): Promise<WeixinGetConfigResponse> {
    const url = `${normalizeBaseUrl(params.baseUrl)}/ilink/bot/getconfig`
    return this.requestJson<WeixinGetConfigResponse>('getconfig', url, {
      method: 'POST',
      headers: this.botPostHeaders(params.botToken),
      body: JSON.stringify({
        ilink_user_id: params.ilinkUserId,
        ...(params.contextToken ? { context_token: params.contextToken } : {}),
        base_info: this.baseInfo
      }),
      signal: params.signal
    })
  }

  async sendTyping(params: {
    readonly baseUrl: string
    readonly botToken: string
    readonly ilinkUserId: string
    readonly typingTicket: string
    readonly status: 1 | 2
    readonly signal?: AbortSignal
  }): Promise<WeixinSimpleResponse> {
    const url = `${normalizeBaseUrl(params.baseUrl)}/ilink/bot/sendtyping`
    return this.requestJson<WeixinSimpleResponse>('sendtyping', url, {
      method: 'POST',
      headers: this.botPostHeaders(params.botToken),
      body: JSON.stringify({
        ilink_user_id: params.ilinkUserId,
        typing_ticket: params.typingTicket,
        status: params.status,
        base_info: this.baseInfo
      }),
      signal: params.signal
    })
  }
}
