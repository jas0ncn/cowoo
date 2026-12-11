import {
  FeishuApiError,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type NormalizedInboundAttachment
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
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { saveThreadAttachment } from '../workspace/thread-attachments.js'

export interface DownloadedInboundAttachments {
  readonly saved: MessageAttachment[]
  readonly skippedNotes: string[]
  readonly inlineNotes: string[]
  readonly failedImageIndices: ReadonlySet<number>
}

export async function downloadInboundAttachments(input: {
  readonly adapter: ConnectorProviderAdapter
  readonly credentials: BotCredentials
  readonly paths: CowooPaths
  readonly threadId: string
  readonly messageId: string
  readonly attachments: readonly NormalizedInboundAttachment[]
}): Promise<DownloadedInboundAttachments> {
  const saved: MessageAttachment[] = []
  const skippedNotes: string[] = []
  const inlineNotes: string[] = []
  const failedImageIndices = new Set<number>()
  let mergeForwardMediaFailed = false
  let standaloneImageFailed = false
  let standaloneFileFailed = false
  let imageCount = 0
  let imageOccurrenceIndex = 0
  let totalBytes = 0

  for (const item of input.attachments) {
    const currentImageIdx = item.kind === 'image' ? imageOccurrenceIndex++ : -1
    if (saved.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      skippedNotes.push(
        `Attachment limit (${MAX_ATTACHMENTS_PER_MESSAGE}) reached; remaining files skipped.`
      )
      break
    }
    if (item.kind === 'image' && imageCount >= MAX_IMAGES_PER_MESSAGE) {
      skippedNotes.push(`Image limit (${MAX_IMAGES_PER_MESSAGE}) reached; extra image skipped.`)
      continue
    }

    try {
      const downloaded = await input.adapter.downloadResource(input.credentials, {
        messageId: item.sourceMessageId ?? input.messageId,
        ...(item.candidateMessageIds?.length
          ? { candidateMessageIds: item.candidateMessageIds }
          : {}),
        fileKey: item.fileKey,
        type: item.kind
      })
      const byteLength = downloaded.bytes.byteLength
      if (byteLength === 0) continue

      const singleLimit =
        item.kind === 'image' ? MAX_IMAGE_ATTACHMENT_BYTES : MAX_FILE_ATTACHMENT_BYTES
      if (byteLength > singleLimit) {
        skippedNotes.push(`Skipped oversized ${item.kind} "${item.fileName ?? item.fileKey}".`)
        continue
      }
      if (totalBytes + byteLength > MAX_TOTAL_ATTACHMENTS_BYTES) {
        skippedNotes.push('Total attachment quota (50 MB) exceeded; remaining files skipped.')
        break
      }

      const attachment = await saveThreadAttachment(input.paths, input.threadId, {
        name: item.fileName ?? downloaded.fileName,
        mimeType: item.mimeType ?? downloaded.mimeType ?? 'application/octet-stream',
        bytes: downloaded.bytes
      })
      saved.push(attachment)
      totalBytes += attachment.size
      if (attachment.kind === 'image') imageCount += 1
    } catch (error) {
      writeDiagnosticLog(console.warn, 'connector-inbound', 'attachment_download_failed', {
        kind: item.kind,
        code: error instanceof FeishuApiError ? error.code : undefined,
        httpStatus: error instanceof FeishuApiError ? error.httpStatus : undefined
      })
      if (currentImageIdx >= 0) failedImageIndices.add(currentImageIdx)
      if (item.candidateMessageIds?.length) {
        mergeForwardMediaFailed = true
      } else if (item.kind === 'image') {
        standaloneImageFailed = true
      } else {
        standaloneFileFailed = true
      }
    }
  }

  if (mergeForwardMediaFailed) {
    inlineNotes.push(
      '_(Some images/files inside the merged forward could not be downloaded due to Feishu cross-chat restrictions and are marked unavailable.)_'
    )
  } else if (standaloneImageFailed || standaloneFileFailed) {
    inlineNotes.push(
      standaloneImageFailed && standaloneFileFailed
        ? '[Image/File (unavailable)]'
        : standaloneImageFailed
          ? '[Image (unavailable)]'
          : '[File (unavailable)]'
    )
  }

  return { saved, skippedNotes, inlineNotes, failedImageIndices }
}
