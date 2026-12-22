import { createCipheriv, createDecipheriv } from 'node:crypto'
import { DEFAULT_WEIXIN_CDN_BASE_URL } from './weixin-http-client.js'
import type { WeixinMedia } from './weixin-types.js'

const HEX_32_PATTERN = /^[0-9a-fA-F]{32}$/

export class WeixinMediaTooLargeError extends Error {
  readonly maxBytes: number
  readonly actualBytes: number

  constructor(maxBytes: number, actualBytes: number) {
    super(`WeChat media exceeds limit (${actualBytes} > ${maxBytes} bytes)`)
    this.name = 'WeixinMediaTooLargeError'
    this.maxBytes = maxBytes
    this.actualBytes = actualBytes
  }
}

/**
 * Resolves the 16-byte AES-128-ECB key according to iLink protocol priority:
 * 1. `image_item.aeskey` (32-char hex -> 16 bytes)
 * 2. `media.aes_key` (Base64 -> 16 raw bytes OR 32 ASCII hex bytes -> 16 bytes)
 * 3. Neither present -> `null` (plaintext media)
 */
export function resolveWeixinAesKey(input: {
  readonly imageAesKeyHex?: string
  readonly mediaAesKeyBase64?: string
}): Buffer | null {
  const hexCandidate = input.imageAesKeyHex?.trim()
  if (hexCandidate && HEX_32_PATTERN.test(hexCandidate)) {
    return Buffer.from(hexCandidate, 'hex')
  }

  const base64Candidate = input.mediaAesKeyBase64?.trim()
  if (!base64Candidate) {
    return null
  }

  const decoded = Buffer.from(base64Candidate, 'base64')
  if (decoded.length === 16) {
    return decoded
  }
  if (decoded.length === 32) {
    const ascii = decoded.toString('utf8')
    if (HEX_32_PATTERN.test(ascii)) {
      return Buffer.from(ascii, 'hex')
    }
  }

  throw new Error(`Invalid WeChat media AES key length (${decoded.length} bytes)`)
}

export function decryptWeixinMedia(payload: Buffer, key: Buffer | null): Buffer {
  if (!key) return payload
  const decipher = createDecipheriv('aes-128-ecb', key, null)
  return Buffer.concat([decipher.update(payload), decipher.final()])
}

export function encryptWeixinMedia(plaintext: Buffer, key: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', key, null)
  return Buffer.concat([cipher.update(plaintext), cipher.final()])
}

const TRUSTED_WEIXIN_CDN_SUFFIXES = ['.weixin.qq.com', '.qpic.cn', '.qlogo.cn'] as const

function isIpLiteralOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (lower === 'localhost' || lower.endsWith('.local')) return true
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) return true
  if (lower.includes(':')) return true
  return false
}

export function validateWeixinMediaUrl(
  rawUrl: string,
  cdnBaseUrl = DEFAULT_WEIXIN_CDN_BASE_URL
): string {
  const parsed = new URL(rawUrl)
  const base = new URL(cdnBaseUrl)
  if (parsed.username || parsed.password) {
    throw new Error('WeChat media URL must not contain credentials')
  }
  if (parsed.origin === base.origin) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Disallowed WeChat media URL protocol: ${parsed.protocol}`)
    }
    const basePath = base.pathname.replace(/\/+$/, '')
    if (basePath && parsed.pathname !== basePath && !parsed.pathname.startsWith(`${basePath}/`)) {
      throw new Error(`WeChat media URL escapes configured CDN path: ${parsed.pathname}`)
    }
    return parsed.toString()
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`WeChat media URL must use HTTPS: ${parsed.protocol}`)
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error(`Disallowed WeChat media port: ${parsed.port}`)
  }
  const hostname = parsed.hostname.toLowerCase()
  if (isIpLiteralOrLocalHost(hostname)) {
    throw new Error(`Disallowed WeChat media host: ${parsed.hostname}`)
  }
  if (!TRUSTED_WEIXIN_CDN_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw new Error(`Untrusted WeChat media host: ${parsed.hostname}`)
  }
  return parsed.toString()
}

export function buildWeixinMediaDownloadUrl(
  media: WeixinMedia,
  cdnBaseUrl = DEFAULT_WEIXIN_CDN_BASE_URL
): string | null {
  if (media.full_url?.trim()) {
    return validateWeixinMediaUrl(media.full_url.trim(), cdnBaseUrl)
  }
  if (media.encrypt_query_param?.trim()) {
    const base = cdnBaseUrl.trim().replace(/\/+$/, '')
    return validateWeixinMediaUrl(
      `${base}/download?encrypted_query_param=${encodeURIComponent(media.encrypt_query_param.trim())}`,
      cdnBaseUrl
    )
  }
  return null
}

export async function downloadWeixinMedia(input: {
  readonly media: WeixinMedia
  readonly imageAesKeyHex?: string
  readonly cdnBaseUrl?: string
  readonly maxBytes: number
  readonly fetchImpl?: typeof fetch
  readonly signal?: AbortSignal
}): Promise<{ readonly bytes: Buffer; readonly contentType: string | null }> {
  const url = buildWeixinMediaDownloadUrl(input.media, input.cdnBaseUrl)
  if (!url) {
    throw new Error('WeChat media item has no full_url or encrypt_query_param')
  }

  const key = resolveWeixinAesKey({
    imageAesKeyHex: input.imageAesKeyHex,
    mediaAesKeyBase64: input.media.aes_key
  })
  // Account for up to 16 bytes of PKCS#7 padding when checking encrypted transfer size.
  const transferMaxBytes = key ? input.maxBytes + 16 : input.maxBytes

  const fetchImpl = input.fetchImpl ?? fetch
  const response = await fetchImpl(url, {
    method: 'GET',
    redirect: 'error',
    signal: input.signal
  })
  if (!response.ok) {
    throw new Error(`WeChat CDN download failed with HTTP ${response.status}`)
  }

  const contentLengthHeader = response.headers.get('content-length')
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10)
    if (Number.isFinite(declaredLength) && declaredLength > transferMaxBytes) {
      await response.body?.cancel()
      throw new WeixinMediaTooLargeError(input.maxBytes, declaredLength)
    }
  }

  const rawBuffer = await readResponseBounded(response, transferMaxBytes, input.maxBytes)
  const decrypted = decryptWeixinMedia(rawBuffer, key)
  if (decrypted.byteLength > input.maxBytes) {
    throw new WeixinMediaTooLargeError(input.maxBytes, decrypted.byteLength)
  }

  return {
    bytes: decrypted,
    contentType: response.headers.get('content-type')
  }
}

async function readResponseBounded(
  response: Response,
  transferMaxBytes: number,
  reportedMaxBytes: number
): Promise<Buffer> {
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer())
    if (buf.byteLength > transferMaxBytes) {
      throw new WeixinMediaTooLargeError(reportedMaxBytes, buf.byteLength)
    }
    return buf
  }

  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > transferMaxBytes) {
        await reader.cancel()
        throw new WeixinMediaTooLargeError(reportedMaxBytes, total)
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
  } finally {
    reader.releaseLock()
  }

  return Buffer.concat(chunks, total)
}
