import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  WeixinMediaTooLargeError,
  decryptWeixinMedia,
  downloadWeixinMedia,
  encryptWeixinMedia,
  resolveWeixinAesKey
} from './weixin-media-crypto.js'

describe('weixin-media-crypto', () => {
  const plaintext = Buffer.from('Cowoo WeChat AES-128-ECB media payload!', 'utf8')
  const key = randomBytes(16)
  const ciphertext = encryptWeixinMedia(plaintext, key)

  it('decrypts using 32-hex image_item.aeskey first', () => {
    const resolved = resolveWeixinAesKey({
      imageAesKeyHex: key.toString('hex'),
      mediaAesKeyBase64: randomBytes(16).toString('base64')
    })
    expect(resolved).toEqual(key)
    expect(decryptWeixinMedia(ciphertext, resolved)).toEqual(plaintext)
  })

  it('decrypts using 16-byte raw Base64 media.aes_key', () => {
    const resolved = resolveWeixinAesKey({
      mediaAesKeyBase64: key.toString('base64')
    })
    expect(resolved).toEqual(key)
    expect(decryptWeixinMedia(ciphertext, resolved)).toEqual(plaintext)
  })

  it('decrypts using 32-byte ASCII hex Base64 media.aes_key', () => {
    const hexAsciiBase64 = Buffer.from(key.toString('hex'), 'utf8').toString('base64')
    const resolved = resolveWeixinAesKey({
      mediaAesKeyBase64: hexAsciiBase64
    })
    expect(resolved).toEqual(key)
    expect(decryptWeixinMedia(ciphertext, resolved)).toEqual(plaintext)
  })

  it('falls back to plaintext when no AES key is provided', () => {
    const resolved = resolveWeixinAesKey({})
    expect(resolved).toBeNull()
    expect(decryptWeixinMedia(plaintext, resolved)).toEqual(plaintext)
  })

  it('downloads from CDN and enforces maxBytes limit before buffering oversized payload', async () => {
    const fetchImpl = (async () =>
      new Response(ciphertext, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' }
      })) as typeof fetch

    const ok = await downloadWeixinMedia({
      media: { encrypt_query_param: 'p1', aes_key: key.toString('base64') },
      cdnBaseUrl: 'http://127.0.0.1:9999/cdn',
      maxBytes: 1024,
      fetchImpl
    })
    expect(ok.bytes).toEqual(plaintext)

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'http://127.0.0.1:9999/cdn/large' },
        cdnBaseUrl: 'http://127.0.0.1:9999/cdn',
        maxBytes: 10,
        fetchImpl: (async () => new Response(Buffer.alloc(100))) as typeof fetch
      })
    ).rejects.toBeInstanceOf(WeixinMediaTooLargeError)
  })

  it('blocks SSRF targets, untrusted hosts, and disables HTTP redirects', async () => {
    let seenRedirect: RequestInit['redirect'] | undefined
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      seenRedirect = init?.redirect
      return new Response(plaintext, { status: 200 })
    }) as typeof fetch

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'http://127.0.0.1:8080/secret' },
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/HTTPS|host/i)

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'https://169.254.169.254/latest/meta-data/' },
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/host/i)

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'https://evil.example.com/payload.bin' },
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/Untrusted/i)

    const allowed = await downloadWeixinMedia({
      media: { full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/download?id=1' },
      maxBytes: 1024,
      fetchImpl
    })
    expect(allowed.bytes).toEqual(plaintext)
    expect(seenRedirect).toBe('error')

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'https://user:pass@novac2c.cdn.weixin.qq.com/c2c/download' },
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/credentials/i)

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'https://novac2c.cdn.weixin.qq.com:8443/c2c/download' },
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/port/i)

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'http://127.0.0.1:9999/other-service/secret' },
        cdnBaseUrl: 'http://127.0.0.1:9999/cdn',
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/CDN path/i)

    await expect(
      downloadWeixinMedia({
        media: { full_url: 'https://cdn-proxy.internal:9200/admin' },
        cdnBaseUrl: 'https://cdn-proxy.internal:8443/c2c',
        maxBytes: 1024,
        fetchImpl
      })
    ).rejects.toThrow(/port|Untrusted/i)
  })
})
