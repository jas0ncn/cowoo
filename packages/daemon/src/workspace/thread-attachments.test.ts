import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_FILE_ATTACHMENT_BYTES, MAX_IMAGE_ATTACHMENT_BYTES } from '@cowoo/shared'
import { resolveCowooPaths, threadAttachmentsDir } from '../paths/cowoo-paths.js'
import {
  detectUtf8Text,
  readThreadAttachment,
  resolveThreadAttachmentPath,
  resolveTurnAttachments,
  saveThreadAttachment,
  SAFE_ATTACHMENT_ID,
  statThreadAttachment
} from './thread-attachments.js'

describe('thread-attachments', () => {
  it('classifies png by mime, jpeg by magic bytes, svg as utf-8 text, and binary by NUL', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-attach-'))
    const paths = resolveCowooPaths(root)
    try {
      const png = await saveThreadAttachment(paths, 't1', {
        name: '../shot.png',
        mimeType: 'image/png',
        bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])
      })
      expect(png).toMatchObject({ kind: 'image', mimeType: 'image/png', name: 'shot.png' })
      expect(SAFE_ATTACHMENT_ID.test(png.id)).toBe(true)

      const jpegMagic = await saveThreadAttachment(paths, 't1', {
        name: 'photo.bin',
        mimeType: 'application/octet-stream',
        bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3])
      })
      expect(jpegMagic.kind).toBe('image')
      expect(jpegMagic).toMatchObject({ mimeType: 'image/jpeg' })

      const svg = await saveThreadAttachment(paths, 't1', {
        name: 'icon.svg',
        mimeType: 'image/svg+xml',
        bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
      })
      expect(svg).toMatchObject({
        kind: 'file',
        isText: true,
        mimeType: 'image/svg+xml',
        name: 'icon.svg'
      })

      const withNul = await saveThreadAttachment(paths, 't1', {
        name: 'blob.bin',
        mimeType: 'application/octet-stream',
        bytes: Uint8Array.from([0x41, 0x00, 0x42]),
        sourceHint: 'downloads'
      })
      expect(withNul).toMatchObject({
        kind: 'file',
        isText: false,
        sourceHint: 'downloads'
      })

      const pdfNamed = await saveThreadAttachment(paths, 't1', {
        name: 'doc.pdf',
        mimeType: 'application/pdf',
        bytes: new TextEncoder().encode('%PDF-1.4 fake')
      })
      expect(pdfNamed).toMatchObject({ kind: 'file', isText: false, mimeType: 'application/pdf' })

      const noExt = await saveThreadAttachment(paths, 't1', {
        name: 'Makefile',
        mimeType: '',
        bytes: new TextEncoder().encode('all:\n\techo ok\n')
      })
      expect(noExt).toMatchObject({ kind: 'file', isText: true, name: 'Makefile' })
      expect(noExt.id.includes('.')).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects path traversal ids and oversized payloads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-attach-safe-'))
    const paths = resolveCowooPaths(root)
    try {
      expect(() => resolveThreadAttachmentPath(paths, 't1', '../escape.txt')).toThrow(
        'Invalid attachment id'
      )
      expect(() => resolveThreadAttachmentPath(paths, 't1', 'a/b.txt')).toThrow(
        'Invalid attachment id'
      )

      await expect(
        saveThreadAttachment(paths, 't1', {
          mimeType: 'image/png',
          bytes: new Uint8Array(MAX_IMAGE_ATTACHMENT_BYTES + 1)
        })
      ).rejects.toThrow('8 MB')

      await expect(
        saveThreadAttachment(paths, 't1', {
          name: 'big.txt',
          mimeType: 'text/plain',
          bytes: new Uint8Array(MAX_FILE_ATTACHMENT_BYTES + 1)
        })
      ).rejects.toThrow('20 MB')

      await expect(
        saveThreadAttachment(paths, 't1', {
          mimeType: 'text/plain',
          bytes: new Uint8Array(0)
        })
      ).rejects.toThrow('empty')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reads with nonblocking open and splits turn attachments by kind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-attach-read-'))
    const paths = resolveCowooPaths(root)
    try {
      const image = await saveThreadAttachment(paths, 't1', {
        name: 'a.png',
        mimeType: 'image/png',
        bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47])
      })
      const text = await saveThreadAttachment(paths, 't1', {
        name: 'notes.md',
        mimeType: 'text/markdown',
        bytes: new TextEncoder().encode('# hi')
      })

      const loaded = await readThreadAttachment(paths, 't1', image.id)
      expect(loaded.isImage).toBe(true)
      expect(loaded.mimeType).toBe('image/png')

      const meta = await statThreadAttachment(paths, 't1', text.id)
      expect(meta).toMatchObject({ id: text.id, size: 4 })
      expect(meta.path).toContain(join('t1', 'attachments'))

      const resolved = resolveTurnAttachments(paths, 't1', [
        image,
        text,
        {
          id: '11111111-2222-3333-4444-555555555555',
          kind: 'folder',
          name: 'logs',
          path: '/Users/alice/logs',
          entryCount: 3
        }
      ])
      expect(resolved.images).toHaveLength(1)
      expect(resolved.fileAttachments).toHaveLength(1)
      expect(resolved.folderAttachments).toEqual([
        {
          id: '11111111-2222-3333-4444-555555555555',
          name: 'logs',
          path: '/Users/alice/logs',
          entryCount: 3
        }
      ])
      expect(resolved.fileAttachments[0]?.path).toBe(
        join(threadAttachmentsDir(paths, 't1'), text.id)
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('detectUtf8Text rejects binary extensions and non-utf8 samples', () => {
    expect(detectUtf8Text(new TextEncoder().encode('ok'), 'a.txt')).toBe(true)
    expect(detectUtf8Text(new TextEncoder().encode('ok'), 'a.pdf')).toBe(false)
    expect(detectUtf8Text(Uint8Array.from([0xff, 0xfe, 0x00, 0x41]), 'wide.txt')).toBe(false)
  })

  it('rejects reading missing attachment files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-attach-missing-'))
    const paths = resolveCowooPaths(root)
    try {
      await mkdir(threadAttachmentsDir(paths, 't1'), { recursive: true })
      await expect(
        readThreadAttachment(paths, 't1', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.txt')
      ).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('thread-attachments route helpers (integration-ish)', () => {
  it('keeps image upload path working via saveThreadAttachment', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-attach-image-compat-'))
    const paths = resolveCowooPaths(root)
    try {
      const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47])
      const saved = await saveThreadAttachment(paths, 'thread-1', {
        name: 'screenshot.png',
        mimeType: 'image/png',
        bytes
      })
      const loaded = await readThreadAttachment(paths, 'thread-1', saved.id)
      expect(Array.from(loaded.bytes)).toEqual([0x89, 0x50, 0x4e, 0x47])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
