import { describe, expect, it } from 'vitest'
import {
  MessageAttachmentSchema,
  MessageImageAttachmentSchema,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  SendMessageInputSchema,
  isImageAttachment
} from './message-schema.js'

describe('MessageAttachmentSchema backward compatibility', () => {
  it('parses legacy image records without kind as image', () => {
    const parsed = MessageImageAttachmentSchema.parse({
      id: 'abc.png',
      name: 'shot.png',
      mimeType: 'image/png',
      size: 1200
    })
    expect(parsed.kind).toBe('image')
    expect(isImageAttachment(parsed)).toBe(true)
  })

  it('parses union for legacy image and new file attachments', () => {
    const image = MessageAttachmentSchema.parse({
      id: 'abc.jpg',
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
      size: 10
    })
    const file = MessageAttachmentSchema.parse({
      id: 'def',
      kind: 'file',
      name: 'notes.md',
      mimeType: 'text/markdown',
      size: 20,
      isText: true,
      sourceHint: 'src'
    })
    expect(image.kind).toBe('image')
    expect(file.kind).toBe('file')
    expect(isImageAttachment(file)).toBe(false)
  })
})

describe('SendMessageInputSchema attachment quotas', () => {
  const base = {
    targetAgentId: 'agent-1',
    content: ''
  }

  it('accepts attachment-only messages', () => {
    const parsed = SendMessageInputSchema.parse({
      ...base,
      attachments: [
        {
          id: 'a1',
          kind: 'file',
          name: 'a.txt',
          mimeType: 'text/plain',
          size: 12,
          isText: true
        }
      ]
    })
    expect(parsed.attachments).toHaveLength(1)
  })

  it('rejects more than max attachments', () => {
    const attachments = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, (_, i) => ({
      id: `f${i}`,
      kind: 'file' as const,
      name: `f${i}.txt`,
      mimeType: 'text/plain',
      size: 1,
      isText: true
    }))
    expect(SendMessageInputSchema.safeParse({ ...base, attachments }).success).toBe(false)
  })

  it('rejects more than max images', () => {
    const attachments = Array.from({ length: MAX_IMAGES_PER_MESSAGE + 1 }, (_, i) => ({
      id: `img${i}.png`,
      kind: 'image' as const,
      name: `img${i}.png`,
      mimeType: 'image/png' as const,
      size: 10
    }))
    expect(SendMessageInputSchema.safeParse({ ...base, attachments }).success).toBe(false)
  })

  it('rejects oversized image, file, zero-byte, and total size', () => {
    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: [
          {
            id: 'big.png',
            kind: 'image',
            name: 'big.png',
            mimeType: 'image/png',
            size: MAX_IMAGE_ATTACHMENT_BYTES + 1
          }
        ]
      }).success
    ).toBe(false)

    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: [
          {
            id: 'big',
            kind: 'file',
            name: 'big.bin',
            mimeType: 'application/octet-stream',
            size: MAX_FILE_ATTACHMENT_BYTES + 1
          }
        ]
      }).success
    ).toBe(false)

    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: [
          {
            id: 'empty',
            kind: 'file',
            name: 'empty.txt',
            mimeType: 'text/plain',
            size: 0
          }
        ]
      }).success
    ).toBe(false)

    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: [
          {
            id: 'a',
            kind: 'file',
            name: 'a.bin',
            mimeType: 'application/octet-stream',
            size: MAX_TOTAL_ATTACHMENTS_BYTES - 1
          },
          {
            id: 'b',
            kind: 'file',
            name: 'b.bin',
            mimeType: 'application/octet-stream',
            size: 2
          }
        ]
      }).success
    ).toBe(false)
  })
})
