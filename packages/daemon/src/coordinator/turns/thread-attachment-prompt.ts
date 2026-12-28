import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import {
  LARGE_TEXT_PREVIEW_BYTES,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_INLINE_TEXT_FILE_BYTES,
  MAX_INLINE_TEXT_TOTAL_BYTES
} from '@cowoo/shared'
import type {
  ResolvedFileAttachment,
  ResolvedFolderAttachment
} from '../../workspace/thread-attachments.js'
import {
  inspectFolderForPrompt,
  type PromptFolderInspection
} from '../../workspace/thread-folder-attachments.js'

const ATTACHED_FILE_CLOSE = '</attached_file>'
const ATTACHED_FOLDER_CLOSE = '</attached_folder>'
export const EMPTY_PROMPT_LEAD_IN = 'The user sent the attached file(s) without additional text.'
export const EMPTY_FOLDER_PROMPT_LEAD_IN =
  'The user sent the attached folder(s) without additional text.'
export const EMPTY_MIXED_PROMPT_LEAD_IN =
  'The user sent the attached file(s) and folder(s) without additional text.'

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

export function escapeAttachedFolderBody(text: string): string {
  return text.replaceAll(ATTACHED_FOLDER_CLOSE, '&lt;/attached_folder&gt;')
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

function openFolderTag(
  folder: ResolvedFolderAttachment,
  extra: Record<string, string | number> = {}
): string {
  const attrs: Array<[string, string | number]> = [
    ['id', folder.id],
    ['name', folder.name],
    ['path', folder.path],
    ...Object.entries(extra)
  ]
  if (folder.sourceHint) attrs.push(['source_hint', folder.sourceHint])
  return `<attached_folder ${attrs
    .map(([key, value]) => `${key}="${escapeXmlAttr(String(value))}"`)
    .join(' ')}>`
}

async function buildFolderBlock(
  folder: ResolvedFolderAttachment,
  inspectFolder: (folderPath: string) => Promise<PromptFolderInspection>
): Promise<string> {
  const inspection = await inspectFolder(folder.path)
  if (!inspection.ok) {
    const extra: Record<string, string | number> = { status: 'unavailable' }
    if (folder.resolvedPath) extra['resolved_path'] = folder.resolvedPath
    const body =
      'Local folder reference attached by the user, but this directory is currently unavailable or unreadable on disk.'
    return [
      openFolderTag(folder, extra),
      escapeAttachedFolderBody(body),
      ATTACHED_FOLDER_CLOSE
    ].join('\n')
  }

  const countAttr = inspection.entryCountTruncated
    ? `${inspection.entryCount}+`
    : String(inspection.entryCount)
  const extra: Record<string, string | number> = { entry_count: countAttr }
  if (inspection.entryCount === 0) extra['empty'] = 'true'
  const resolvedPath = inspection.resolvedPath ?? folder.resolvedPath
  if (resolvedPath) extra['resolved_path'] = resolvedPath

  const lines: string[] = [
    'Local folder reference attached by the user (not a mounted project workspace root). Use your local file/directory tools to inspect files inside this path on demand; avoid blindly recursing into huge directories.'
  ]
  if (inspection.entryCount === 0) {
    lines.push('This directory is currently empty.')
  } else if (inspection.sampleEntries.length > 0) {
    lines.push(`Top-level entries (showing ${inspection.sampleEntries.length} of ${countAttr}):`)
    for (const entry of inspection.sampleEntries) {
      lines.push(`- ${entry}`)
    }
  }
  return [
    openFolderTag(folder, extra),
    escapeAttachedFolderBody(lines.join('\n')),
    ATTACHED_FOLDER_CLOSE
  ].join('\n')
}

export interface AttachmentPromptContextOptions {
  readonly readBytes?: (attachment: ResolvedFileAttachment) => Promise<Buffer>
  readonly inspectFolder?: (folderPath: string) => Promise<PromptFolderInspection>
}

/**
 * Build Layer-1 attachment prompt XML for non-image file and folder attachments.
 * Images stay on the multimodal path and are not included here.
 */
export async function buildAttachmentPromptContext(
  fileAttachments: readonly ResolvedFileAttachment[],
  folderOrReadBytes?:
    | readonly ResolvedFolderAttachment[]
    | ((attachment: ResolvedFileAttachment) => Promise<Buffer>),
  options?: AttachmentPromptContextOptions
): Promise<string> {
  const folderAttachments = Array.isArray(folderOrReadBytes) ? folderOrReadBytes : []
  const readBytes =
    typeof folderOrReadBytes === 'function'
      ? folderOrReadBytes
      : (options?.readBytes ?? readAttachmentBytes)
  const inspectFolder = options?.inspectFolder ?? inspectFolderForPrompt

  if (fileAttachments.length === 0 && folderAttachments.length === 0) return ''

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
    const guidance = `Showing first ${n} of ${attachment.size} bytes. Prefer \`cowoo attachment search ${attachment.id} "<query>"\` or \`cowoo attachment read ${attachment.id} --start-line 1 --max-lines 200\` to inspect the rest (read-only and pre-authorized without shell or file permission prompts). Only fall back to reading \`${attachment.path}\` directly if the \`cowoo\` CLI is unavailable.`
    blocks.push(
      [
        openTag(attachment, 'preview', { preview_bytes: n }),
        escapeAttachedFileBody(`${guidance}\n\n${previewText}`),
        ATTACHED_FILE_CLOSE
      ].join('\n')
    )
  }

  for (const folder of folderAttachments) {
    blocks.push(await buildFolderBlock(folder, inspectFolder))
  }

  return blocks.join('\n\n')
}

export function composeTurnPromptParts(input: {
  readonly diffContext: string
  readonly artifactSelectionContext?: string
  readonly attachmentContext: string
  readonly prompt: string
  readonly hasFileAttachments: boolean
  readonly hasFolderAttachments?: boolean
}): string {
  const parts: string[] = []
  if (input.diffContext) parts.push(input.diffContext)
  if (input.artifactSelectionContext) parts.push(input.artifactSelectionContext)
  if (input.attachmentContext) {
    const hasFiles = input.hasFileAttachments
    const hasFolders = Boolean(input.hasFolderAttachments)
    if (!input.prompt.trim() && (hasFiles || hasFolders)) {
      const leadIn =
        hasFiles && hasFolders
          ? EMPTY_MIXED_PROMPT_LEAD_IN
          : hasFolders
            ? EMPTY_FOLDER_PROMPT_LEAD_IN
            : EMPTY_PROMPT_LEAD_IN
      parts.push(`${leadIn}\n\n${input.attachmentContext}`)
    } else {
      parts.push(input.attachmentContext)
    }
  }
  if (input.prompt.trim()) parts.push(input.prompt)
  return parts.join('\n\n')
}
