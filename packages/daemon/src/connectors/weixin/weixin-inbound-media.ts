import {
  WEIXIN_ITEM_TYPE,
  WeixinMediaTooLargeError,
  downloadWeixinMedia,
  type WeixinFileItem,
  type WeixinImageItem,
  type WeixinMessage,
  type WeixinRefMessage
} from '@cowoo/connector'
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  writeDiagnosticLog,
  type MessageAttachment
} from '@cowoo/shared'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { saveThreadAttachment } from '../../workspace/thread-attachments.js'
import type { WeixinAccountRecord, WeixinRepository } from './weixin-repository.js'

export type WeixinInboundMediaItem =
  | { readonly kind: 'image'; readonly item: WeixinImageItem }
  | { readonly kind: 'file'; readonly item: WeixinFileItem }

export interface ParsedWeixinInboundPayload {
  readonly text: string
  readonly quotedText: string | null
  readonly hasUntranscribedVoice: boolean
  readonly mediaItems: readonly WeixinInboundMediaItem[]
}

function resolveQuotedPreview(
  weixinRepo: WeixinRepository,
  refMsg: WeixinRefMessage
): string | null {
  const inlineParts: string[] = []
  if (refMsg.title?.trim()) inlineParts.push(refMsg.title.trim())
  const nestedText = refMsg.message_item?.text_item?.text?.trim()
  if (nestedText) inlineParts.push(nestedText)
  if (inlineParts.length > 0) return inlineParts.join(': ').slice(0, 280)
  if (refMsg.svr_id?.trim()) return weixinRepo.lookupQuotedMessagePreview(refMsg.svr_id)
  return null
}

export function parseWeixinInboundItems(
  weixinRepo: WeixinRepository,
  msg: WeixinMessage
): ParsedWeixinInboundPayload {
  const textParts: string[] = []
  const mediaItems: WeixinInboundMediaItem[] = []
  let quotedText: string | null = null
  let hasUntranscribedVoice = false

  for (const item of msg.item_list ?? []) {
    if (!quotedText && item.ref_msg) {
      quotedText = resolveQuotedPreview(weixinRepo, item.ref_msg)
    }
    if (item.type === WEIXIN_ITEM_TYPE.TEXT) {
      const t = item.text_item?.text?.trim()
      if (t) textParts.push(t)
    } else if (item.type === WEIXIN_ITEM_TYPE.VOICE) {
      const transcript = item.voice_item?.text?.trim()
      if (transcript) textParts.push(transcript)
      else hasUntranscribedVoice = true
    } else if (item.type === WEIXIN_ITEM_TYPE.IMAGE && item.image_item) {
      mediaItems.push({ kind: 'image', item: item.image_item })
    } else if (item.type === WEIXIN_ITEM_TYPE.FILE && item.file_item) {
      mediaItems.push({ kind: 'file', item: item.file_item })
    }
  }

  return {
    text: textParts.join('\n').trim(),
    quotedText,
    hasUntranscribedVoice,
    mediaItems
  }
}

export async function downloadWeixinInboundAttachments(input: {
  readonly paths: CowooPaths
  readonly account: WeixinAccountRecord
  readonly threadId: string
  readonly items: readonly WeixinInboundMediaItem[]
  readonly fetchImpl?: typeof fetch
}): Promise<{ readonly saved: MessageAttachment[]; readonly skippedNotes: string[] }> {
  const saved: MessageAttachment[] = []
  const skippedNotes: string[] = []
  let imageCount = 0
  let totalBytes = 0

  for (const entry of input.items) {
    if (saved.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      skippedNotes.push(
        `[Attachment limit (${MAX_ATTACHMENTS_PER_MESSAGE}) reached; extra items skipped.]`
      )
      break
    }
    if (entry.kind === 'image' && imageCount >= MAX_IMAGES_PER_MESSAGE) {
      skippedNotes.push(`[Image limit (${MAX_IMAGES_PER_MESSAGE}) reached; extra image skipped.]`)
      continue
    }

    const media = entry.item.media
    if (!media) {
      skippedNotes.push(`[${entry.kind === 'image' ? 'Image' : 'File'} unavailable.]`)
      continue
    }

    const singleLimit =
      entry.kind === 'image' ? MAX_IMAGE_ATTACHMENT_BYTES : MAX_FILE_ATTACHMENT_BYTES

    try {
      const downloaded = await downloadWeixinMedia({
        media,
        imageAesKeyHex: entry.kind === 'image' ? entry.item.aeskey : undefined,
        cdnBaseUrl: input.account.cdnBaseUrl,
        maxBytes: singleLimit,
        fetchImpl: input.fetchImpl,
        signal: AbortSignal.timeout(30_000)
      })
      if (downloaded.bytes.byteLength === 0) continue

      if (totalBytes + downloaded.bytes.byteLength > MAX_TOTAL_ATTACHMENTS_BYTES) {
        skippedNotes.push('[Total attachment quota (50 MB) exceeded; remaining files skipped.]')
        break
      }

      const fileName =
        entry.kind === 'file' ? entry.item.file_name?.trim() || 'weixin-file' : 'weixin-image.png'
      const attachment = await saveThreadAttachment(input.paths, input.threadId, {
        name: fileName,
        mimeType: downloaded.contentType ?? 'application/octet-stream',
        bytes: downloaded.bytes
      })
      saved.push(attachment)
      totalBytes += attachment.size
      if (attachment.kind === 'image') imageCount += 1
    } catch (error) {
      if (error instanceof WeixinMediaTooLargeError) {
        const label = entry.kind === 'file' ? entry.item.file_name || 'file' : 'image'
        skippedNotes.push(`[Skipped oversized ${label}.]`)
      } else {
        writeDiagnosticLog(console.warn, 'weixin-inbound', 'media_download_failed', {
          kind: entry.kind,
          error: error instanceof Error ? error.message : String(error)
        })
        skippedNotes.push(`[${entry.kind === 'image' ? 'Image' : 'File'} download failed.]`)
      }
    }
  }

  return { saved, skippedNotes }
}
