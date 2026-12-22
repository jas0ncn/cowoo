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
        maxBytes: 10,
        fetchImpl: (async () => new Response(Buffer.alloc(100))) as typeof fetch
      })
    ).rejects.toBeInstanceOf(WeixinMediaTooLargeError)
  })
})
