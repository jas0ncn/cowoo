import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import {
  MAX_IMAGE_ATTACHMENT_BYTES,
  readThreadImageAttachment,
  resolveThreadImageAttachmentPath,
  saveThreadImageAttachment
} from './thread-image-attachments.js'

describe('thread-image-attachments', () => {
  it('saves and reads valid image attachments and rejects unsafe ids or oversized payloads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-img-attach-'))
    const paths = resolveCowooPaths(root)
    try {
      const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47])
      const saved = await saveThreadImageAttachment(paths, 'thread-1', {
        name: '../screenshot.png',
        mimeType: 'image/png',
        bytes
      })
      expect(saved.name).toBe('screenshot.png')
      expect(saved.mimeType).toBe('image/png')
      expect(saved.kind).toBe('image')
      expect(saved.size).toBe(4)

      const loaded = await readThreadImageAttachment(paths, 'thread-1', saved.id)
      expect(loaded.mimeType).toBe('image/png')
      expect(Array.from(loaded.bytes)).toEqual([0x89, 0x50, 0x4e, 0x47])

      expect(() => resolveThreadImageAttachmentPath(paths, 'thread-1', '../escape.png')).toThrow(
        'Invalid attachment id'
      )
      await expect(
        saveThreadImageAttachment(paths, 'thread-1', {
          mimeType: 'image/svg+xml',
          bytes
        })
      ).rejects.toThrow('Unsupported image type')
      await expect(
        saveThreadImageAttachment(paths, 'thread-1', {
          mimeType: 'image/png',
          bytes: new Uint8Array(MAX_IMAGE_ATTACHMENT_BYTES + 1)
        })
      ).rejects.toThrow('8 MB')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
