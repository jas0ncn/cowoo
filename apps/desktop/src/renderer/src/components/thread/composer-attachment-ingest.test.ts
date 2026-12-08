import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENTS_BYTES
} from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  buildIngestNotice,
  validateCandidates,
  type DroppedFileCandidate
} from './composer-attachment-ingest'
import type { LocalFileInspection } from '@/types/desktop-bridge'
import type { PendingComposerAttachment } from '@/state/composer-attachments-store'

function file(name: string, size: number, type = 'text/plain'): File {
  return new File([new Uint8Array(size)], name, { type })
}

function candidate(
  name: string,
  size: number,
  opts: Partial<DroppedFileCandidate> & { type?: string } = {}
): DroppedFileCandidate {
  const { type = 'text/plain', localPath = `/tmp/${name}`, isDirectoryEntry = false } = opts
  return {
    file: file(name, size, type),
    localPath,
    isDirectoryEntry
  }
}

function inspection(
  path: string,
  patch: Partial<Extract<LocalFileInspection, { kind: 'file' }>> = {}
): LocalFileInspection {
  return {
    path,
    kind: 'file',
    size: patch.size ?? 10,
    parentDir: patch.parentDir ?? 'tmp'
  }
}

describe('validateCandidates', () => {
  it('partially accepts mixed drops and records skip reasons', () => {
    const current: PendingComposerAttachment[] = []
    const incoming = [
      candidate('ok.txt', 100),
      candidate('folder', 0, { isDirectoryEntry: true, localPath: '/tmp/folder' }),
      candidate('empty.txt', 0),
      candidate('big.bin', MAX_FILE_ATTACHMENT_BYTES + 1, { type: 'application/octet-stream' }),
      candidate('photo.png', 50, { type: 'image/png', localPath: '/tmp/photo.png' }),
      candidate('ok.txt', 100, { localPath: '/tmp/ok.txt' })
    ]
    const inspections = new Map<string, LocalFileInspection>([
      ['/tmp/ok.txt', inspection('/tmp/ok.txt', { size: 100, parentDir: 'tmp' })],
      ['/tmp/folder', { path: '/tmp/folder', kind: 'directory' }],
      ['/tmp/empty.txt', inspection('/tmp/empty.txt', { size: 0 })],
      ['/tmp/big.bin', inspection('/tmp/big.bin', { size: MAX_FILE_ATTACHMENT_BYTES + 1 })],
      ['/tmp/photo.png', inspection('/tmp/photo.png', { size: 50 })]
    ])

    const result = validateCandidates({ current, incoming, inspections })
    expect(result.accepted.map((item) => item.name)).toEqual(['ok.txt', 'photo.png'])
    expect(result.accepted[0]?.kind).toBe('file')
    expect(result.accepted[1]?.kind).toBe('image')
    expect(result.skips.map((s) => s.reasonKey)).toEqual([
      'attachments.errFolder',
      'attachments.errEmpty',
      'attachments.errTooLarge',
      'attachments.noticeDuplicate'
    ])
  })

  it('enforces attachment count, image subset, and total size quotas', () => {
    const current: PendingComposerAttachment[] = Array.from(
      { length: MAX_ATTACHMENTS_PER_MESSAGE - 1 },
      (_, i) => ({
        localId: `id-${i}`,
        kind: 'file' as const,
        file: file(`f${i}.txt`, 10),
        previewUrl: null,
        name: `f${i}.txt`,
        mimeType: 'text/plain',
        size: 10,
        dedupKey: `path:/tmp/f${i}.txt`
      })
    )
    const overCount = validateCandidates({
      current,
      incoming: [candidate('extra.txt', 10, { localPath: '/tmp/extra.txt' })],
      inspections: new Map([['/tmp/extra.txt', inspection('/tmp/extra.txt', { size: 10 })]])
    })
    expect(overCount.accepted).toHaveLength(1)

    const atCap = validateCandidates({
      current: [...current, overCount.accepted[0]!],
      incoming: [candidate('overflow.txt', 10, { localPath: '/tmp/overflow.txt' })],
      inspections: new Map([['/tmp/overflow.txt', inspection('/tmp/overflow.txt', { size: 10 })]])
    })
    expect(atCap.accepted).toHaveLength(0)
    expect(atCap.skips[0]?.reasonKey).toBe('attachments.errMaxCount')
    expect(atCap.skips[0]?.params).toEqual({ max: MAX_ATTACHMENTS_PER_MESSAGE })

    const images: PendingComposerAttachment[] = Array.from(
      { length: MAX_IMAGES_PER_MESSAGE },
      (_, i) => ({
        localId: `img-${i}`,
        kind: 'image' as const,
        file: file(`i${i}.png`, 10, 'image/png'),
        previewUrl: null,
        name: `i${i}.png`,
        mimeType: 'image/png',
        size: 10,
        dedupKey: `path:/tmp/i${i}.png`
      })
    )
    const imageCap = validateCandidates({
      current: images,
      incoming: [candidate('more.png', 10, { type: 'image/png', localPath: '/tmp/more.png' })],
      inspections: new Map([['/tmp/more.png', inspection('/tmp/more.png', { size: 10 })]])
    })
    expect(imageCap.skips[0]?.reasonKey).toBe('attachments.errMaxImages')

    const totalCap = validateCandidates({
      current: [
        {
          localId: 'heavy',
          kind: 'file',
          file: file('heavy.bin', MAX_TOTAL_ATTACHMENTS_BYTES - 100),
          previewUrl: null,
          name: 'heavy.bin',
          mimeType: 'application/octet-stream',
          size: MAX_TOTAL_ATTACHMENTS_BYTES - 100,
          dedupKey: 'path:/tmp/heavy.bin'
        }
      ],
      incoming: [candidate('tail.bin', 200, { localPath: '/tmp/tail.bin' })],
      inspections: new Map([['/tmp/tail.bin', inspection('/tmp/tail.bin', { size: 200 })]])
    })
    expect(totalCap.skips[0]?.reasonKey).toBe('attachments.errMaxTotalSize')

    const oversizedImage = validateCandidates({
      current: [],
      incoming: [
        candidate('huge.png', MAX_IMAGE_ATTACHMENT_BYTES + 1, {
          type: 'image/png',
          localPath: '/tmp/huge.png'
        })
      ],
      inspections: new Map([
        ['/tmp/huge.png', inspection('/tmp/huge.png', { size: MAX_IMAGE_ATTACHMENT_BYTES + 1 })]
      ])
    })
    expect(oversizedImage.skips[0]?.reasonKey).toBe('attachments.errTooLarge')
  })

  it('keeps same-name files from different directories when paths differ', () => {
    const result = validateCandidates({
      current: [],
      incoming: [
        candidate('config.json', 40, { localPath: '/a/config.json' }),
        candidate('config.json', 50, { localPath: '/b/config.json' })
      ],
      inspections: new Map([
        ['/a/config.json', inspection('/a/config.json', { size: 40, parentDir: 'a' })],
        ['/b/config.json', inspection('/b/config.json', { size: 50, parentDir: 'b' })]
      ])
    })
    expect(result.accepted).toHaveLength(2)
    expect(result.accepted.map((item) => item.parentDir)).toEqual(['a', 'b'])
  })
})

const formatNoticeMessage = (_key: string, fallback: string, params?: Record<string, unknown>) => {
  if (!params) return fallback
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
    fallback
  )
}

describe('buildIngestNotice', () => {
  it('builds info, warning, and error notices', () => {
    expect(
      buildIngestNotice(formatNoticeMessage, 0, [
        { name: 'a.txt', reasonKey: 'attachments.noticeDuplicate', params: { name: 'a.txt' } }
      ])?.level
    ).toBe('info')
    expect(
      buildIngestNotice(formatNoticeMessage, 1, [
        { name: 'logs/', reasonKey: 'attachments.errFolder' },
        { name: 'x', reasonKey: 'attachments.errEmpty', params: { name: 'x' } }
      ])?.level
    ).toBe('warning')
    expect(
      buildIngestNotice(formatNoticeMessage, 0, [
        { name: 'logs/', reasonKey: 'attachments.errFolder' }
      ])?.level
    ).toBe('error')
  })
})
