import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import {
  LARGE_TEXT_PREVIEW_BYTES,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_INLINE_TEXT_FILE_BYTES,
  MAX_INLINE_TEXT_TOTAL_BYTES
} from '@cowoo/shared'
import type { ResolvedFileAttachment } from '../../workspace/thread-attachments.js'

const ATTACHED_FILE_CLOSE = '</attached_file>'
export const EMPTY_PROMPT_LEAD_IN = 'The user sent the attached file(s) without additional text.'

export function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function escapeAttachedFileBody(text: string): string {
  return text.replaceAll(ATTACHED_FILE_CLOSE, '&lt;/attached_file&gt;')
}

/** Trim trailing incomplete UTF-8 sequence so TextDecoder(fatal) can succeed. */
export function trimUtf8Boundary(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength === 0) return bytes
  let end = bytes.byteLength
  while (end > 0 && (bytes[end - 1]! & 0xc0) === 0x80) end -= 1
  if (end === 0) return bytes.subarray(0, 0)
  const lead = bytes[end - 1]!
  const trail = bytes.byteLength - end
  if (lead >= 0xf0) {
    if (trail < 3) end -= 1
  } else if (lead >= 0xe0) {
    if (trail < 2) end -= 1
  } else if (lead >= 0xc0) {
    if (trail < 1) end -= 1
  } else if (lead >= 0x80) {
    end -= 1
  }
  return bytes.subarray(0, end)
}

function decodeUtf8OrNull(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function hasNul(bytes: Uint8Array): boolean {
  return bytes.includes(0)
}

function openTag(
  attachment: ResolvedFileAttachment,
  mode: 'inline' | 'preview' | 'reference',
  extra: Record<string, string | number> = {}
): string {
  const attrs: Array<[string, string | number]> = [
    ['id', attachment.id],
    ['name', attachment.name],
    ['mime_type', attachment.mimeType],
    ['size', attachment.size],
    ['path', attachment.path],
    ['mode', mode],
    ...Object.entries(extra)
  ]
  if (attachment.sourceHint) attrs.push(['source_hint', attachment.sourceHint])
  return `<attached_file ${attrs
    .map(([key, value]) => `${key}="${escapeXmlAttr(String(value))}"`)
    .join(' ')}>`
}

function buildReferenceBlock(attachment: ResolvedFileAttachment): string {
  const body = `Binary or non-UTF-8 attachment stored at \`${attachment.path}\`. Use your native file-reading capability (such as PDF inspection) or local tools if supported. If you cannot read this format, tell the user honestly instead of guessing.`
  return [openTag(attachment, 'reference'), body, ATTACHED_FILE_CLOSE].join('\n')
}

export async function readAttachmentBytes(attachment: ResolvedFileAttachment): Promise<Buffer> {
  const file = await open(attachment.path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new Error('Attachment is not a regular file')
    if (info.size > MAX_FILE_ATTACHMENT_BYTES) throw new Error('Attachment exceeds size limit')
    const buffer = Buffer.alloc(info.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return buffer.subarray(0, offset)
  } finally {
    await file.close()
  }
}

/**
 * Build Layer-1 attachment prompt XML for non-image file attachments.
 * Images stay on the multimodal path and are not included here.
 */
export async function buildAttachmentPromptContext(
  fileAttachments: readonly ResolvedFileAttachment[],
  readBytes: (attachment: ResolvedFileAttachment) => Promise<Buffer> = readAttachmentBytes
): Promise<string> {
  if (fileAttachments.length === 0) return ''

  let remainingInlineBytes = MAX_INLINE_TEXT_TOTAL_BYTES
  const blocks: string[] = []

  for (const attachment of fileAttachments) {
    if (attachment.isText !== true) {
      blocks.push(buildReferenceBlock(attachment))
      continue
    }

    let bytes: Buffer
    try {
      bytes = await readBytes(attachment)
    } catch {
      blocks.push(buildReferenceBlock(attachment))
      continue
    }

    if (hasNul(bytes)) {
      blocks.push(buildReferenceBlock(attachment))
      continue
    }

    const canInline =
      bytes.byteLength <= MAX_INLINE_TEXT_FILE_BYTES && bytes.byteLength <= remainingInlineBytes
    if (canInline) {
      const text = decodeUtf8OrNull(bytes)
      if (text === null) {
        blocks.push(buildReferenceBlock(attachment))
        continue
      }
      remainingInlineBytes -= bytes.byteLength
      blocks.push(
        [openTag(attachment, 'inline'), escapeAttachedFileBody(text), ATTACHED_FILE_CLOSE].join(
          '\n'
        )
      )
      continue
    }

    const previewLen = Math.min(LARGE_TEXT_PREVIEW_BYTES, bytes.byteLength)
    const previewSlice = trimUtf8Boundary(bytes.subarray(0, previewLen))
    const previewText = decodeUtf8OrNull(previewSlice) ?? ''
    const n = previewSlice.byteLength
    const guidance = `Showing first ${n} of ${attachment.size} bytes. Prefer Cowoo MCP \`search_thread_attachment(attachment_id="${attachment.id}", query="...")\` or \`read_thread_attachment(attachment_id="${attachment.id}", start_line=1, max_lines=200)\` to inspect the rest (read-only and pre-authorized without shell or file permission prompts). Only fall back to reading \`${attachment.path}\` directly if Cowoo MCP tools are unavailable.`
    blocks.push(
      [
        openTag(attachment, 'preview', { preview_bytes: n }),
        escapeAttachedFileBody(`${guidance}\n\n${previewText}`),
        ATTACHED_FILE_CLOSE
      ].join('\n')
    )
  }

  return blocks.join('\n\n')
}

export function composeTurnPromptParts(input: {
  readonly diffContext: string
  readonly attachmentContext: string
  readonly prompt: string
  readonly hasFileAttachments: boolean
}): string {
  const parts: string[] = []
  if (input.diffContext) parts.push(input.diffContext)
  if (input.attachmentContext) {
    if (!input.prompt.trim() && input.hasFileAttachments) {
      parts.push(`${EMPTY_PROMPT_LEAD_IN}\n\n${input.attachmentContext}`)
    } else {
      parts.push(input.attachmentContext)
    }
  }
  if (input.prompt.trim()) parts.push(input.prompt)
  return parts.join('\n\n')
}
