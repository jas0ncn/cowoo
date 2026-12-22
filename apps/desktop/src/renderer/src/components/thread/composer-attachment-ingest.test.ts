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
import { normalizeFolderPathForDedup } from './composer-folder-ingest'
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

function fileInspection(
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

function dirInspection(
  path: string,
  patch: Partial<Extract<LocalFileInspection, { kind: 'directory' }>> = {}
): LocalFileInspection {
  const normalizedPath = patch.normalizedPath ?? path.replace(/\/+$/, '')
  const parts = normalizedPath.split('/').filter(Boolean)
  return {
    path,
    normalizedPath,
    kind: 'directory',
    name: patch.name ?? parts[parts.length - 1] ?? '/',
    parentDir: patch.parentDir ?? parts[parts.length - 2] ?? '',
    entryCount: patch.entryCount ?? 3,
    entryCountTruncated: patch.entryCountTruncated ?? false,
    isSymlink: patch.isSymlink ?? false,
    ...(patch.resolvedPath ? { resolvedPath: patch.resolvedPath } : {})
  }
}

describe('validateCandidates', () => {
  it('accepts mixed drops including folders in desktop mode and records skip reasons', () => {
    const current: PendingComposerAttachment[] = []
    const incoming = [
      candidate('ok.txt', 100),
      candidate('folder', 0, { isDirectoryEntry: true, localPath: '/tmp/folder' }),
      candidate('empty.txt', 0),
      candidate('big.bin', MAX_FILE_ATTACHMENT_BYTES + 1, { type: 'application/octet-stream' }),
      candidate('photo.png', 50, { type: 'image/png', localPath: '/tmp/photo.png' }),
      candidate('ok.txt', 100, { localPath: '/tmp/ok.txt' }),
      candidate('folder', 0, { isDirectoryEntry: true, localPath: '/tmp/folder/' })
    ]
    const inspections = new Map<string, LocalFileInspection>([
      ['/tmp/ok.txt', fileInspection('/tmp/ok.txt', { size: 100, parentDir: 'tmp' })],
      ['/tmp/folder', dirInspection('/tmp/folder', { entryCount: 0 })],
      [
        '/tmp/folder/',
        dirInspection('/tmp/folder/', { normalizedPath: '/tmp/folder', entryCount: 0 })
      ],
      ['/tmp/empty.txt', fileInspection('/tmp/empty.txt', { size: 0 })],
      ['/tmp/big.bin', fileInspection('/tmp/big.bin', { size: MAX_FILE_ATTACHMENT_BYTES + 1 })],
      ['/tmp/photo.png', fileInspection('/tmp/photo.png', { size: 50 })]
    ])

    const result = validateCandidates({ current, incoming, inspections, allowFolders: true })
    expect(result.accepted.map((item) => [item.kind, item.name])).toEqual([
      ['file', 'ok.txt'],
      ['folder', 'folder'],
      ['image', 'photo.png']
    ])
    expect(result.skips.map((s) => s.reasonKey)).toEqual([
      'attachments.errEmpty',
      'attachments.errTooLarge',
      'attachments.noticeDuplicate',
      'attachments.noticeDuplicateFolder'
    ])
  })

  it('rejects folder drops with Web Mode guidance when desktop folder capability is absent', () => {
    const result = validateCandidates({
      current: [],
      incoming: [candidate('logs', 0, { isDirectoryEntry: true, localPath: '' })],
      inspections: new Map(),
      allowFolders: false
    })
    expect(result.accepted).toHaveLength(0)
    expect(result.skips[0]?.reasonKey).toBe('attachments.errFolderWebMode')
  })

  it('enforces shared total cap while exempting folders from image and byte quotas', () => {
    const images: PendingComposerAttachment[] = Array.from(
      { length: MAX_IMAGES_PER_MESSAGE },
      (_, i) => ({
        localId: `img-${i}`,
        kind: 'image' as const,
        file: file(`i${i}.png`, 10, 'image/png'),
        previewUrl: null,
        name: `i${i}.png`,
        mimeType: 'image/png',
        size: 6 * 1024 * 1024,
        dedupKey: `path:/tmp/i${i}.png`
      })
    )
    const foldersResult = validateCandidates({
      current: images,
      incoming: [
        candidate('dir-a', 0, { isDirectoryEntry: true, localPath: '/tmp/dir-a' }),
        candidate('dir-b', 0, { isDirectoryEntry: true, localPath: '/tmp/dir-b' }),
        candidate('dir-c', 0, { isDirectoryEntry: true, localPath: '/tmp/dir-c' })
      ],
      inspections: new Map([
        ['/tmp/dir-a', dirInspection('/tmp/dir-a')],
        ['/tmp/dir-b', dirInspection('/tmp/dir-b')],
        ['/tmp/dir-c', dirInspection('/tmp/dir-c')]
      ]),
      allowFolders: true
    })
    expect(foldersResult.accepted).toHaveLength(
      MAX_ATTACHMENTS_PER_MESSAGE - MAX_IMAGES_PER_MESSAGE
    )
    expect(foldersResult.skips[0]?.reasonKey).toBe('attachments.errMaxCount')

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
      incoming: [
        candidate('tail.bin', 200, { localPath: '/tmp/tail.bin' }),
        candidate('logs', 0, { isDirectoryEntry: true, localPath: '/tmp/logs' })
      ],
      inspections: new Map([
        ['/tmp/tail.bin', fileInspection('/tmp/tail.bin', { size: 200 })],
        ['/tmp/logs', dirInspection('/tmp/logs')]
      ]),
      allowFolders: true
    })
    expect(totalCap.accepted).toHaveLength(1)
    expect(totalCap.accepted[0]?.kind).toBe('folder')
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
        ['/tmp/huge.png', fileInspection('/tmp/huge.png', { size: MAX_IMAGE_ATTACHMENT_BYTES + 1 })]
      ])
    })
    expect(oversizedImage.skips[0]?.reasonKey).toBe('attachments.errTooLarge')
  })

  it('allows parent+child folders, same-basename disambiguation, and platform-specific dedup', () => {
    expect(normalizeFolderPathForDedup('/Users/Alice/Logs/', 'darwin')).toBe(
      normalizeFolderPathForDedup('/users/alice/logs', 'darwin')
    )
    expect(normalizeFolderPathForDedup('/Users/Alice/Logs/', 'linux')).not.toBe(
      normalizeFolderPathForDedup('/users/alice/logs', 'linux')
    )

    const result = validateCandidates({
      current: [],
      incoming: [
        candidate('repo', 0, { isDirectoryEntry: true, localPath: '/work/repo' }),
        candidate('src', 0, { isDirectoryEntry: true, localPath: '/work/repo/src' }),
        candidate('src', 0, { isDirectoryEntry: true, localPath: '/other/src' })
      ],
      inspections: new Map([
        ['/work/repo', dirInspection('/work/repo', { parentDir: 'work' })],
        ['/work/repo/src', dirInspection('/work/repo/src', { parentDir: 'repo' })],
        ['/other/src', dirInspection('/other/src', { parentDir: 'other' })]
      ]),
      allowFolders: true,
      platform: 'darwin'
    })
    expect(result.accepted).toHaveLength(3)
    expect(result.accepted.map((item) => item.parentDir)).toEqual(['work', 'repo', 'other'])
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
  it('builds info, warning, and error notices including duplicate folders', () => {
    expect(
      buildIngestNotice(formatNoticeMessage, 0, [
        { name: 'logs', reasonKey: 'attachments.noticeDuplicateFolder', params: { name: 'logs' } }
      ])?.level
    ).toBe('info')
    expect(
      buildIngestNotice(formatNoticeMessage, 1, [
        { name: 'logs', reasonKey: 'attachments.errFolderWebMode' },
        { name: 'x', reasonKey: 'attachments.errEmpty', params: { name: 'x' } }
      ])?.level
    ).toBe('warning')
    expect(
      buildIngestNotice(formatNoticeMessage, 0, [
        { name: 'logs', reasonKey: 'attachments.errFolderWebMode' }
      ])?.level
    ).toBe('error')
  })
})
