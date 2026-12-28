import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

import {
  decodeUtf8TextBytes,
  normalizeHistoricalMimeType,
  readHistoricalText,
  resolveHistoricalMediaKind
} from './ArtifactHistoricalMediaView'

describe('ArtifactHistoricalMediaView MIME and UTF-8 text classification', () => {
  it('strips MIME parameters and normalizes casing before classifying', () => {
    expect(normalizeHistoricalMimeType('application/json; charset=utf-8')).toBe('application/json')
    expect(normalizeHistoricalMimeType('  TEXT/Plain ; Charset=UTF-8 ')).toBe('text/plain')

    expect(resolveHistoricalMediaKind(undefined, 'application/json; charset=utf-8')).toBe('text')
    expect(resolveHistoricalMediaKind(undefined, 'application/xml; charset=utf-8')).toBe('text')
    expect(resolveHistoricalMediaKind(undefined, 'application/x-ndjson; charset=utf-8')).toBe(
      'text'
    )
    expect(resolveHistoricalMediaKind(undefined, 'application/ld+json; charset=utf-8')).toBe('text')
    expect(resolveHistoricalMediaKind(undefined, 'application/pdf; version=1.7')).toBe('pdf')
    expect(resolveHistoricalMediaKind(undefined, 'image/svg+xml; charset=utf-8')).toBe('image')
    expect(resolveHistoricalMediaKind(undefined, 'video/mp4; codecs="avc1.42E01E"')).toBe('video')
    expect(resolveHistoricalMediaKind(undefined, 'application/octet-stream')).toBe('other')
  })

  it('decodes UTF-8 source text for octet-stream revisions and rejects binary payloads', async () => {
    const pySource = 'def greet(name: str) -> str:\n    return f"你好, {name}"\n'
    expect(decodeUtf8TextBytes(new TextEncoder().encode(pySource))).toBe(pySource)

    const pyBlob = new Blob([pySource], { type: 'application/octet-stream' })
    expect(await readHistoricalText(pyBlob, 'other')).toBe(pySource)

    const jsonBlob = new Blob(['{"ok":true}'], { type: 'application/json; charset=utf-8' })
    expect(await readHistoricalText(jsonBlob, 'text')).toBe('{"ok":true}')

    // Rejects NUL bytes and invalid UTF-8 sequences.
    expect(decodeUtf8TextBytes(Uint8Array.from([0x70, 0x79, 0x00, 0x31]))).toBeNull()
    expect(decodeUtf8TextBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]))).toBeNull()
    const binBlob = new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])], {
      type: 'application/octet-stream'
    })
    expect(await readHistoricalText(binBlob, 'other')).toBeNull()
  })
})
