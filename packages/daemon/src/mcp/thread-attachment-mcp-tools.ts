import type { DatabaseSync } from 'node:sqlite'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  SAFE_ATTACHMENT_ID,
  findReferencedThreadAttachment,
  listReferencedThreadAttachments,
  readThreadAttachment,
  type ThreadAttachmentMessageRef
} from '../workspace/thread-attachments.js'
import {
  COWOO_MCP_TOOL_NAMES,
  ListThreadAttachmentsToolInputSchema,
  ReadThreadAttachmentToolInputSchema,
  SearchThreadAttachmentToolInputSchema
} from './cowoo-mcp-contract.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from './cowoo-mcp-tool-executor.js'

const READ_CONTENT_HARD_CAP = 32 * 1024
const SEARCH_OUTPUT_HARD_CAP = 16 * 1024

const ATTACHMENT_MCP_TOOL_NAMES = new Set<string>([
  COWOO_MCP_TOOL_NAMES.listThreadAttachments,
  COWOO_MCP_TOOL_NAMES.readThreadAttachment,
  COWOO_MCP_TOOL_NAMES.searchThreadAttachment
])

export function isThreadAttachmentMcpTool(toolName: string): boolean {
  return ATTACHMENT_MCP_TOOL_NAMES.has(toolName)
}

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

function decodeUtf8OrNull(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function truncateToHardCap(text: string, hardCap: number): { text: string; truncated: boolean } {
  const encoded = Buffer.from(text, 'utf8')
  if (encoded.byteLength <= hardCap) return { text, truncated: false }
  let end = hardCap
  while (end > 0 && (encoded[end - 1]! & 0xc0) === 0x80) end -= 1
  return { text: encoded.subarray(0, end).toString('utf8'), truncated: true }
}

async function loadReferencedText(
  paths: CowooPaths,
  db: DatabaseSync,
  caller: CowooMcpCallerContext,
  attachmentId: string
): Promise<
  | { ok: true; ref: ThreadAttachmentMessageRef; text: string }
  | { ok: false; result: CowooMcpToolResult }
> {
  if (!SAFE_ATTACHMENT_ID.test(attachmentId)) {
    return { ok: false, result: textResult('Invalid attachment_id.', true) }
  }
  const ref = findReferencedThreadAttachment(paths, db, caller.threadId, attachmentId)
  if (!ref) {
    return {
      ok: false,
      result: textResult(
        `Attachment "${attachmentId}" is not referenced by any message in this thread.`,
        true
      )
    }
  }
  if (ref.kind === 'folder') {
    return {
      ok: false,
      result: textResult(
        JSON.stringify({
          attachment_id: ref.id,
          name: ref.name,
          kind: 'folder',
          path: ref.path,
          message:
            'This attachment is a local folder reference, not a hosted file snapshot. Use your local file/directory tools to inspect files under path instead of read_thread_attachment or search_thread_attachment.'
        }),
        true
      )
    }
  }
  let bytes: Buffer
  try {
    const loaded = await readThreadAttachment(paths, caller.threadId, attachmentId)
    bytes = loaded.bytes
  } catch (error) {
    return {
      ok: false,
      result: textResult(error instanceof Error ? error.message : String(error), true)
    }
  }
  if (bytes.includes(0)) {
    return {
      ok: false,
      result: textResult(
        JSON.stringify({
          attachment_id: ref.id,
          name: ref.name,
          path: ref.path,
          mimeType: ref.mimeType,
          size: ref.size,
          message:
            'This attachment is binary or non-UTF-8. Use the hosted path with a native reader if supported.'
        }),
        true
      )
    }
  }
  const text = decodeUtf8OrNull(bytes)
  if (text === null) {
    return {
      ok: false,
      result: textResult(
        JSON.stringify({
          attachment_id: ref.id,
          name: ref.name,
          path: ref.path,
          mimeType: ref.mimeType,
          size: ref.size,
          message:
            'This attachment is binary or non-UTF-8. Use the hosted path with a native reader if supported.'
        }),
        true
      )
    }
  }
  return { ok: true, ref, text }
}

export async function executeThreadAttachmentMcpTool(
  deps: { readonly db: DatabaseSync; readonly paths?: CowooPaths },
  caller: CowooMcpCallerContext,
  toolName: string,
  rawArgs: unknown
): Promise<CowooMcpToolResult | undefined> {
  if (!isThreadAttachmentMcpTool(toolName)) return undefined
  if (!deps.paths) {
    return textResult('Thread attachment tools require Cowoo path configuration.', true)
  }
  const { paths, db } = deps

  if (toolName === COWOO_MCP_TOOL_NAMES.listThreadAttachments) {
    const parsed = ListThreadAttachmentsToolInputSchema.safeParse(rawArgs ?? {})
    if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
    const attachments = listReferencedThreadAttachments(paths, db, caller.threadId)
    return textResult(JSON.stringify({ attachments }))
  }

  if (toolName === COWOO_MCP_TOOL_NAMES.readThreadAttachment) {
    const parsed = ReadThreadAttachmentToolInputSchema.safeParse(rawArgs)
    if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
    const startLine = parsed.data.start_line ?? 1
    const maxLines = parsed.data.max_lines ?? 200
    const loaded = await loadReferencedText(paths, db, caller, parsed.data.attachment_id)
    if (!loaded.ok) return loaded.result

    const lines = loaded.text.split(/\r?\n/)
    const totalLines = lines.length
    const startIndex = Math.min(Math.max(startLine - 1, 0), totalLines)
    const endIndexExclusive = Math.min(startIndex + maxLines, totalLines)
    let content = lines.slice(startIndex, endIndexExclusive).join('\n')
    const capped = truncateToHardCap(content, READ_CONTENT_HARD_CAP)
    content = capped.text
    const hasMore = endIndexExclusive < totalLines || capped.truncated
    return textResult(
      JSON.stringify({
        attachment_id: loaded.ref.id,
        name: loaded.ref.name,
        total_lines: totalLines,
        start_line: startIndex + 1,
        end_line: startIndex >= endIndexExclusive ? startIndex : endIndexExclusive,
        truncated: capped.truncated,
        has_more: hasMore,
        content
      })
    )
  }

  if (toolName === COWOO_MCP_TOOL_NAMES.searchThreadAttachment) {
    const parsed = SearchThreadAttachmentToolInputSchema.safeParse(rawArgs)
    if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
    const maxMatches = parsed.data.max_matches ?? 20
    const caseSensitive = parsed.data.case_sensitive ?? false
    const loaded = await loadReferencedText(paths, db, caller, parsed.data.attachment_id)
    if (!loaded.ok) return loaded.result

    const query = parsed.data.query
    const hayQuery = caseSensitive ? query : query.toLowerCase()
    const lines = loaded.text.split(/\r?\n/)
    const matches: Array<{
      line: number
      text: string
      before: string | null
      after: string | null
    }> = []

    for (let i = 0; i < lines.length && matches.length < maxMatches; i += 1) {
      const lineText = lines[i]!
      const hay = caseSensitive ? lineText : lineText.toLowerCase()
      if (!hay.includes(hayQuery)) continue
      matches.push({
        line: i + 1,
        text: lineText,
        before: i > 0 ? lines[i - 1]! : null,
        after: i + 1 < lines.length ? lines[i + 1]! : null
      })
    }

    let payload = JSON.stringify({
      attachment_id: loaded.ref.id,
      name: loaded.ref.name,
      query,
      match_count: matches.length,
      matches
    })
    const capped = truncateToHardCap(payload, SEARCH_OUTPUT_HARD_CAP)
    if (capped.truncated) {
      // Drop matches until payload fits the hard cap.
      let reduced = [...matches]
      while (reduced.length > 0) {
        reduced = reduced.slice(0, -1)
        payload = JSON.stringify({
          attachment_id: loaded.ref.id,
          name: loaded.ref.name,
          query,
          match_count: reduced.length,
          truncated: true,
          matches: reduced
        })
        if (Buffer.byteLength(payload, 'utf8') <= SEARCH_OUTPUT_HARD_CAP) break
      }
      if (Buffer.byteLength(payload, 'utf8') > SEARCH_OUTPUT_HARD_CAP) {
        payload = JSON.stringify({
          attachment_id: loaded.ref.id,
          name: loaded.ref.name,
          query,
          match_count: 0,
          truncated: true,
          matches: []
        })
      }
    }
    return textResult(payload)
  }

  return undefined
}
