import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, realpath, writeFile, type FileHandle } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import {
  isFileAttachment,
  isFolderAttachment,
  isImageAttachment,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  type MessageAttachment,
  type MessageFileAttachment,
  type MessageImageAttachment,
  type MessageImageMimeType
} from '@cowoo/shared'
import { threadAttachmentsDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { openCanonicalRegularFile } from './file-range-stream.js'
import { isWithinRoot } from './project-directory.js'
import {
  cleanAttachmentName,
  cleanSourceHint,
  detectImageMimeFromMagic,
  detectUtf8Text,
  EXT_TO_IMAGE_MIME,
  EXT_TO_MIME,
  extensionOf,
  inferMimeType,
  MIME_TO_EXT,
  normalizeContentType,
  normalizeImageMimeType
} from './thread-attachment-classify.js'

export { MAX_FILE_ATTACHMENT_BYTES, MAX_IMAGE_ATTACHMENT_BYTES }
export {
  cleanAttachmentName,
  cleanSourceHint,
  detectImageMimeFromMagic,
  detectUtf8Text,
  normalizeContentType,
  normalizeImageMimeType,
  stripControlChars
} from './thread-attachment-classify.js'

export const SAFE_ATTACHMENT_ID = /^[a-f0-9-]+(?:\.[a-z0-9]{1,16})?$/i

export interface ResolvedImageAttachment {
  readonly id: string
  readonly name: string
  readonly mimeType: MessageImageMimeType
  readonly path: string
  readonly size: number
}

export interface ResolvedFileAttachment {
  readonly id: string
  readonly name: string
  readonly mimeType: string
  readonly path: string
  readonly size: number
  readonly isText?: boolean
  readonly sourceHint?: string
}

export interface ResolvedFolderAttachment {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly entryCount?: number
  readonly entryCountTruncated?: boolean
  readonly sourceHint?: string
  readonly isSymlink?: boolean
  readonly resolvedPath?: string
}

function assertSafeAttachmentId(attachmentId: string): void {
  if (!SAFE_ATTACHMENT_ID.test(attachmentId) || basename(attachmentId) !== attachmentId) {
    throw new Error('Invalid attachment id')
  }
}

export function resolveThreadAttachmentPath(
  paths: CowooPaths,
  threadId: string,
  attachmentId: string
): string {
  assertSafeAttachmentId(attachmentId)
  const dir = resolve(threadAttachmentsDir(paths, threadId))
  const filePath = resolve(join(dir, attachmentId))
  if (filePath !== dir && !filePath.startsWith(dir + sep)) {
    throw new Error('Invalid attachment id')
  }
  return filePath
}

export async function saveThreadAttachment(
  paths: CowooPaths,
  threadId: string,
  input: {
    readonly name?: string
    readonly mimeType: string
    readonly bytes: Uint8Array
    readonly sourceHint?: string
  }
): Promise<MessageImageAttachment | MessageFileAttachment> {
  if (input.bytes.byteLength === 0) {
    throw new Error('Attachment file is empty.')
  }

  const contentType = normalizeContentType(input.mimeType)
  const imageMime =
    normalizeImageMimeType(contentType) ??
    (contentType === '' || contentType === 'application/octet-stream'
      ? detectImageMimeFromMagic(input.bytes)
      : null)

  if (imageMime) {
    if (input.bytes.byteLength > MAX_IMAGE_ATTACHMENT_BYTES) {
      throw new Error('Image exceeds the 8 MB limit.')
    }
    const ext = MIME_TO_EXT[imageMime]
    const id = `${randomUUID()}.${ext}`
    const cleanName = cleanAttachmentName(input.name, `image.${ext}`)
    await writeAttachmentBytes(paths, threadId, id, input.bytes)
    const attachment: MessageImageAttachment = {
      id,
      kind: 'image',
      name: cleanName,
      mimeType: imageMime,
      size: input.bytes.byteLength
    }
    return attachment
  }

  if (input.bytes.byteLength > MAX_FILE_ATTACHMENT_BYTES) {
    throw new Error('File exceeds the 20 MB limit.')
  }

  const fallbackName = 'file'
  const cleanName = cleanAttachmentName(input.name, fallbackName)
  const isText = detectUtf8Text(input.bytes, cleanName)
  const mimeType = inferMimeType(cleanName, contentType, isText)
  const ext = extensionOf(cleanName)
  const uuid = randomUUID()
  const id = ext && /^[a-z0-9]{1,16}$/i.test(ext) ? `${uuid}.${ext}` : uuid
  const sourceHint = cleanSourceHint(input.sourceHint)
  await writeAttachmentBytes(paths, threadId, id, input.bytes)

  const attachment: MessageFileAttachment = {
    id,
    kind: 'file',
    name: cleanName,
    mimeType,
    size: input.bytes.byteLength,
    isText,
    ...(sourceHint ? { sourceHint } : {})
  }
  return attachment
}

async function writeAttachmentBytes(
  paths: CowooPaths,
  threadId: string,
  id: string,
  bytes: Uint8Array
): Promise<void> {
  const dir = threadAttachmentsDir(paths, threadId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, id), bytes, { mode: 0o600 })
}

export async function readThreadAttachment(
  paths: CowooPaths,
  threadId: string,
  attachmentId: string
): Promise<{ readonly bytes: Buffer; readonly mimeType: string; readonly isImage: boolean }> {
  const filePath = resolveThreadAttachmentPath(paths, threadId, attachmentId)
  const file = await open(filePath, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw Object.assign(new Error('Attachment unavailable'), { code: 'ENOENT' })
    if (info.size > MAX_FILE_ATTACHMENT_BYTES) {
      throw new Error('Attachment exceeds size limit')
    }
    const buffer = Buffer.alloc(info.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    const bytes = buffer.subarray(0, offset)
    const ext = extensionOf(attachmentId)
    const imageMime = ext ? EXT_TO_IMAGE_MIME[ext] : undefined
    if (imageMime) {
      return { bytes, mimeType: imageMime, isImage: true }
    }
    const mimeType = (ext && EXT_TO_MIME[ext]) || 'application/octet-stream'
    return { bytes, mimeType, isImage: false }
  } finally {
    await file.close()
  }
}

export async function openThreadAttachment(
  paths: CowooPaths,
  threadId: string,
  attachmentId: string
): Promise<{
  readonly handle: FileHandle
  readonly size: number
  readonly mimeType: string
  readonly isImage: boolean
}> {
  assertSafeAttachmentId(attachmentId)
  const dir = await realpath(threadAttachmentsDir(paths, threadId))
  const filePath = resolve(join(dir, attachmentId))
  if (!isWithinRoot(dir, filePath)) {
    throw new Error('Invalid attachment id')
  }
  const { handle, info } = await openCanonicalRegularFile(filePath)
  const ext = extensionOf(attachmentId)
  const imageMime = ext ? EXT_TO_IMAGE_MIME[ext] : undefined
  if (imageMime) {
    return { handle, size: info.size, mimeType: imageMime, isImage: true }
  }
  const mimeType = (ext && EXT_TO_MIME[ext]) || 'application/octet-stream'
  return { handle, size: info.size, mimeType, isImage: false }
}

export async function statThreadAttachment(
  paths: CowooPaths,
  threadId: string,
  attachmentId: string
): Promise<{ readonly id: string; readonly path: string; readonly size: number }> {
  const filePath = resolveThreadAttachmentPath(paths, threadId, attachmentId)
  const canonicalPath = await realpath(filePath)
  const dir = await realpath(threadAttachmentsDir(paths, threadId))
  if (!isWithinRoot(dir, canonicalPath)) {
    throw new Error('Invalid attachment id')
  }
  const file = await open(
    canonicalPath,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
  )
  try {
    const info = await file.stat()
    if (!info.isFile()) throw Object.assign(new Error('Attachment not found'), { code: 'ENOENT' })
    return { id: attachmentId, path: canonicalPath, size: info.size }
  } finally {
    await file.close()
  }
}

export function resolveTurnAttachments(
  paths: CowooPaths,
  threadId: string,
  attachments: readonly MessageAttachment[]
): {
  readonly images: ResolvedImageAttachment[]
  readonly fileAttachments: ResolvedFileAttachment[]
  readonly folderAttachments: ResolvedFolderAttachment[]
} {
  const images: ResolvedImageAttachment[] = []
  const fileAttachments: ResolvedFileAttachment[] = []
  const folderAttachments: ResolvedFolderAttachment[] = []
  for (const attachment of attachments) {
    if (isFolderAttachment(attachment)) {
      folderAttachments.push({
        id: attachment.id,
        name: attachment.name,
        path: attachment.path,
        ...(attachment.entryCount != null ? { entryCount: attachment.entryCount } : {}),
        ...(attachment.entryCountTruncated != null
          ? { entryCountTruncated: attachment.entryCountTruncated }
          : {}),
        ...(attachment.sourceHint ? { sourceHint: attachment.sourceHint } : {}),
        ...(attachment.isSymlink != null ? { isSymlink: attachment.isSymlink } : {}),
        ...(attachment.resolvedPath ? { resolvedPath: attachment.resolvedPath } : {})
      })
      continue
    }
    const path = resolveThreadAttachmentPath(paths, threadId, attachment.id)
    if (isImageAttachment(attachment)) {
      const ext = extensionOf(attachment.id)
      const mimeType = (ext && EXT_TO_IMAGE_MIME[ext]) || attachment.mimeType
      images.push({
        id: attachment.id,
        name: attachment.name,
        mimeType,
        path,
        size: attachment.size
      })
      continue
    }
    if (isFileAttachment(attachment)) {
      fileAttachments.push({
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        path,
        size: attachment.size,
        ...(attachment.isText != null ? { isText: attachment.isText } : {}),
        ...(attachment.sourceHint ? { sourceHint: attachment.sourceHint } : {})
      })
    }
  }
  return { images, fileAttachments, folderAttachments }
}

export function resolveTurnImageAttachments(
  paths: CowooPaths,
  threadId: string,
  attachments: readonly MessageAttachment[]
): ResolvedImageAttachment[] {
  return resolveTurnAttachments(paths, threadId, attachments).images
}

export {
  findReferencedThreadAttachment,
  hasThreadAttachments,
  listReferencedThreadAttachments,
  type ThreadAttachmentMessageRef
} from './thread-attachment-refs.js'
