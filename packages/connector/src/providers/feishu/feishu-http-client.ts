import type { BotCredentials } from '../../connector-provider-adapter.js'
import { feishuApiBaseUrl } from './feishu-scopes.js'

export class FeishuApiError extends Error {
  readonly code: number | undefined
  readonly httpStatus: number | undefined

  constructor(message: string, options?: { readonly code?: number; readonly httpStatus?: number }) {
    super(message)
    this.name = 'FeishuApiError'
    this.code = options?.code
    this.httpStatus = options?.httpStatus
  }
}

export interface FeishuJsonResponse<T = Record<string, unknown>> {
  readonly code?: number
  readonly msg?: string
  readonly data?: T
  readonly bot?: Record<string, unknown>
}

export interface FeishuBinaryResponse {
  readonly bytes: Uint8Array
  readonly contentType?: string
  readonly fileName?: string
}

export interface FeishuApiTransport {
  requestJson<T = Record<string, unknown>>(
    credentials: BotCredentials,
    options: {
      readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
      readonly path: string
      readonly query?: Record<string, string | number | boolean | undefined>
      readonly body?: unknown
      readonly signal?: AbortSignal
    }
  ): Promise<FeishuJsonResponse<T>>

  uploadFormData<T = Record<string, unknown>>(
    credentials: BotCredentials,
    options: {
      readonly path: string
      readonly formData: FormData
    }
  ): Promise<FeishuJsonResponse<T>>

  downloadBinary(
    credentials: BotCredentials,
    options: {
      readonly path: string
      readonly query?: Record<string, string | undefined>
    }
  ): Promise<FeishuBinaryResponse>
}

interface CachedToken {
  readonly token: string
  readonly expiresAt: number
}

function parseContentDispositionFileName(header: string | null): string | undefined {
  if (!header) return undefined
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim())
    } catch {
      return utf8Match[1].trim()
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(header)
  if (quotedMatch?.[1]) return quotedMatch[1].trim()
  const bareMatch = /filename=([^;]+)/i.exec(header)
  return bareMatch?.[1]?.trim()
}

function buildUrl(
  credentials: BotCredentials,
  path: string,
  query?: Record<string, string | number | boolean | undefined>
): string {
  const url = new URL(path, feishuApiBaseUrl(credentials.domain))
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value))
      }
    }
  }
  return url.toString()
}

export class FetchFeishuApiTransport implements FeishuApiTransport {
  private readonly tokenCache = new Map<string, CachedToken>()

  private cacheKey(credentials: BotCredentials): string {
    return `${credentials.domain}:${credentials.appId}`
  }

  private async getTenantAccessToken(
    credentials: BotCredentials,
    signal?: AbortSignal
  ): Promise<string> {
    const key = this.cacheKey(credentials)
    const cached = this.tokenCache.get(key)
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.token
    }

    const response = await fetch(
      `${feishuApiBaseUrl(credentials.domain)}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          app_id: credentials.appId,
          app_secret: credentials.appSecret
        })
      }
    )

    const payload = (await response.json()) as {
      code?: number
      msg?: string
      tenant_access_token?: string
      expire?: number
    }

    if (!response.ok || (payload.code !== undefined && payload.code !== 0)) {
      throw new Error(
        `Feishu auth failed (${payload.code ?? response.status}): ${payload.msg ?? response.statusText}`
      )
    }

    if (!payload.tenant_access_token) {
      throw new Error('Feishu auth succeeded without returning tenant_access_token')
    }

    const ttlMs = Math.max(60, (payload.expire ?? 7200) - 120) * 1000
    this.tokenCache.set(key, {
      token: payload.tenant_access_token,
      expiresAt: Date.now() + ttlMs
    })
    return payload.tenant_access_token
  }

  async requestJson<T = Record<string, unknown>>(
    credentials: BotCredentials,
    options: {
      readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
      readonly path: string
      readonly query?: Record<string, string | number | boolean | undefined>
      readonly body?: unknown
      readonly signal?: AbortSignal
    }
  ): Promise<FeishuJsonResponse<T>> {
    const token = await this.getTenantAccessToken(credentials, options.signal)
    const response = await fetch(buildUrl(credentials, options.path, options.query), {
      method: options.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: options.signal ?? AbortSignal.timeout(15_000)
    })

    const rawText = await response.text()
    let payload: FeishuJsonResponse<T>
    try {
      payload = rawText ? (JSON.parse(rawText) as FeishuJsonResponse<T>) : {}
    } catch {
      throw new Error(`Feishu API returned non-JSON response (${response.status})`)
    }

    if (!response.ok && payload.code === undefined) {
      throw new FeishuApiError(`Feishu API error (${response.status}): ${response.statusText}`, {
        httpStatus: response.status
      })
    }

    return payload
  }

  async uploadFormData<T = Record<string, unknown>>(
    credentials: BotCredentials,
    options: {
      readonly path: string
      readonly formData: FormData
    }
  ): Promise<FeishuJsonResponse<T>> {
    const token = await this.getTenantAccessToken(credentials)
    const response = await fetch(buildUrl(credentials, options.path), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`
      },
      body: options.formData
    })
    const payload = (await response.json()) as FeishuJsonResponse<T>
    if (!response.ok || (payload.code !== undefined && payload.code !== 0)) {
      throw new Error(
        `Feishu upload failed (${payload.code ?? response.status}): ${payload.msg ?? response.statusText}`
      )
    }
    return payload
  }

  async downloadBinary(
    credentials: BotCredentials,
    options: {
      readonly path: string
      readonly query?: Record<string, string | undefined>
    }
  ): Promise<FeishuBinaryResponse> {
    const token = await this.getTenantAccessToken(credentials)
    const response = await fetch(buildUrl(credentials, options.path, options.query), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(25_000)
    })
    if (!response.ok) {
      let code: number | undefined
      let detail = response.statusText
      try {
        const raw = await response.text()
        const parsed = raw ? (JSON.parse(raw) as { code?: number; msg?: string }) : null
        if (parsed?.code !== undefined) {
          code = parsed.code
          detail = `${parsed.code}: ${parsed.msg ?? response.statusText}`
        }
      } catch {
        // Keep HTTP statusText when error body is not JSON.
      }
      throw new FeishuApiError(`Feishu resource download failed (${response.status} / ${detail})`, {
        code,
        httpStatus: response.status
      })
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      bytes,
      contentType: response.headers.get('content-type') ?? undefined,
      fileName: parseContentDispositionFileName(response.headers.get('content-disposition'))
    }
  }
}

export function assertFeishuOk<T>(response: FeishuJsonResponse<T>, context: string): T {
  if (response.code !== undefined && response.code !== 0) {
    throw new FeishuApiError(
      `${context} (${response.code}): ${response.msg ?? 'Unknown Feishu API error'}`,
      { code: response.code }
    )
  }
  return (response.data ?? ({} as T)) as T
}
