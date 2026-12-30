import { describe, expect, it } from 'vitest'
import {
  MessageAttachmentSchema,
  MessageFolderAttachmentSchema,
  MessageImageAttachmentSchema,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_FOLDER_ENTRY_COUNT,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  SendMessageInputSchema,
  isAbsoluteLocalPath,
  isFileAttachment,
  isFolderAttachment,
  isIgnoredFolderNoiseName,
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
    expect(isFileAttachment(file)).toBe(true)
    expect(isFolderAttachment(file)).toBe(false)
  })

  it('parses folder attachments and separates type guards cleanly', () => {
    const folder = MessageAttachmentSchema.parse({
      id: 'dir-1',
      kind: 'folder',
      name: 'crash-logs',
      path: '/Users/alice/Downloads/crash-logs',
      entryCount: 18,
      entryCountTruncated: false,
      sourceHint: 'Downloads',
      isSymlink: true,
      resolvedPath: '/Volumes/Data/crash-logs'
    })
    expect(folder.kind).toBe('folder')
    expect(isFolderAttachment(folder)).toBe(true)
    expect(isImageAttachment(folder)).toBe(false)
    expect(isFileAttachment(folder)).toBe(false)

    expect(isAbsoluteLocalPath('/Users/alice/docs')).toBe(true)
    expect(isAbsoluteLocalPath('C:\\Users\\alice\\docs')).toBe(true)
    expect(isAbsoluteLocalPath('\\\\server\\share\\folder')).toBe(true)
    expect(isAbsoluteLocalPath('relative/path')).toBe(false)
    expect(isAbsoluteLocalPath('file:///Users/alice/docs')).toBe(false)
    expect(isAbsoluteLocalPath('/Users/alice/\0bad')).toBe(false)

    expect(isIgnoredFolderNoiseName('.DS_Store')).toBe(true)
    expect(isIgnoredFolderNoiseName('Thumbs.db')).toBe(true)
    expect(isIgnoredFolderNoiseName('desktop.ini')).toBe(true)
    expect(isIgnoredFolderNoiseName('README.md')).toBe(false)

    expect(
      MessageFolderAttachmentSchema.safeParse({
        id: 'bad-rel',
        kind: 'folder',
        name: 'rel',
        path: 'relative/dir'
      }).success
    ).toBe(false)
    expect(
      MessageFolderAttachmentSchema.safeParse({
        id: 'bad-count',
        kind: 'folder',
        name: 'big',
        path: '/tmp/big',
        entryCount: MAX_FOLDER_ENTRY_COUNT + 1
      }).success
    ).toBe(false)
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

  it('allows folder-only and empty-folder messages, shares total count cap, and excludes folders from image and byte caps', () => {
    const emptyFolder = {
      id: 'dir-empty',
      kind: 'folder' as const,
      name: 'empty-dir',
      path: '/tmp/empty-dir',
      entryCount: 0,
      entryCountTruncated: false
    }
    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: [emptyFolder]
      }).success
    ).toBe(true)

    const eightImagesAndTwoFolders = [
      ...Array.from({ length: MAX_IMAGES_PER_MESSAGE }, (_, i) => ({
        id: `img-${i}.png`,
        kind: 'image' as const,
        name: `img-${i}.png`,
        mimeType: 'image/png' as const,
        size: 6 * 1024 * 1024
      })),
      {
        id: 'folder-1',
        kind: 'folder' as const,
        name: 'logs-a',
        path: '/tmp/logs-a',
        entryCount: 1000,
        entryCountTruncated: true
      },
      {
        id: 'folder-2',
        kind: 'folder' as const,
        name: 'logs-b',
        path: '/tmp/logs-b',
        entryCount: 0
      }
    ]
    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: eightImagesAndTwoFolders
      }).success
    ).toBe(true)

    expect(
      SendMessageInputSchema.safeParse({
        ...base,
        attachments: [
          ...eightImagesAndTwoFolders,
          { id: 'folder-3', kind: 'folder' as const, name: 'extra', path: '/tmp/extra' }
        ]
      }).success
    ).toBe(false)
  })
})

import { MessageQuoteSchema as quoteSchema } from './message-schema.js'
it('requires one matching peer message and paired discussion metadata', () => {
  const q = {
    source: 'discussion' as const,
    scope: 'message' as const,
    sourceMessageId: 'm',
    parts: [{ messageId: 'm', text: 'hello' }],
    discussion: {
      discussionId: 'd',
      topic: 'Fake',
      fromAgentId: 'x',
      toAgentId: 'y',
      fromAgentName: 'Fake',
      toAgentName: 'Fake',
      createdAt: 1
    }
  }
  expect(quoteSchema.safeParse(q).success).toBe(true)
  for (const bad of [
    { source: undefined },
    { discussion: undefined },
    { scope: 'turn' },
    { sourceMessageId: 'other' },
    { parts: [...q.parts, ...q.parts] }
  ])
    expect(quoteSchema.safeParse({ ...q, ...bad }).success).toBe(false)
})
