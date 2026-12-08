import { isImageAttachment, type MessageImageAttachment } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  MAX_IMAGE_ATTACHMENT_BYTES,
  normalizeImageMimeType,
  readThreadAttachment,
  resolveThreadAttachmentPath,
  resolveTurnImageAttachments,
  saveThreadAttachment,
  type ResolvedImageAttachment
} from './thread-attachments.js'

export {
  MAX_IMAGE_ATTACHMENT_BYTES,
  normalizeImageMimeType,
  resolveTurnImageAttachments,
  type ResolvedImageAttachment
}

export async function saveThreadImageAttachment(
  paths: CowooPaths,
  threadId: string,
  input: {
    readonly name?: string
    readonly mimeType: string
    readonly bytes: Uint8Array
  }
): Promise<MessageImageAttachment> {
  const mimeType = normalizeImageMimeType(input.mimeType)
  if (!mimeType) {
    throw new Error('Unsupported image type. Use PNG, JPEG, WebP, or GIF.')
  }
  const attachment = await saveThreadAttachment(paths, threadId, {
    ...input,
    mimeType
  })
  if (!isImageAttachment(attachment)) {
    throw new Error('Unsupported image type. Use PNG, JPEG, WebP, or GIF.')
  }
  return attachment
}

export function resolveThreadImageAttachmentPath(
  paths: CowooPaths,
  threadId: string,
  attachmentId: string
): { readonly path: string; readonly mimeType: MessageImageAttachment['mimeType'] } {
  const path = resolveThreadAttachmentPath(paths, threadId, attachmentId)
  const ext = attachmentId.slice(attachmentId.lastIndexOf('.') + 1).toLowerCase()
  const mimeByExt: Record<string, MessageImageAttachment['mimeType']> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif'
  }
  const mimeType = mimeByExt[ext]
  if (!mimeType) {
    throw new Error('Unsupported image attachment extension')
  }
  return { path, mimeType }
}

export async function readThreadImageAttachment(
  paths: CowooPaths,
  threadId: string,
  attachmentId: string
): Promise<{ readonly bytes: Buffer; readonly mimeType: MessageImageAttachment['mimeType'] }> {
  const { bytes, mimeType, isImage } = await readThreadAttachment(paths, threadId, attachmentId)
  if (!isImage) {
    throw new Error('Image attachment unavailable')
  }
  return { bytes, mimeType: mimeType as MessageImageAttachment['mimeType'] }
}
