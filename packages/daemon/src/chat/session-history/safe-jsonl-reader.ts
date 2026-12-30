import { displayStructuredAgentMentions } from '@cowoo/shared'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress } from 'node:zlib'

const MAX_RECORD_BYTES = 16 * 1024 * 1024

export const MAX_TRANSCRIPT_STEPS = 256
const MAX_TOOL_OUTPUT_CHARS = 1600
const MAX_TURN_CONTENT_CHARS = 32_000
const BASE64_DATA_URI_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{200,}/gi
const HIDDEN_BLOCK_PATTERNS: readonly RegExp[] = [
  /<botmux_routing>[\s\S]*?<\/botmux_routing>/gi,
  /<botmux_builtin_skills>[\s\S]*?<\/botmux_builtin_skills>/gi,
  /<botmux_lark_tool>[\s\S]*?<\/botmux_lark_tool>/gi,
  /<botmux_reminder>[\s\S]*?<\/botmux_reminder>/gi,
  /<identity>[\s\S]*?<\/identity>/gi,
  /<role\b[^>]*>[\s\S]*?<\/role>/gi,
  /<session_id>[\s\S]*?<\/session_id>/gi,
  /<sender\b[^>]*\/?>/gi,
  /<mentions>[\s\S]*?<\/mentions>/gi,
  /<available_bots>[\s\S]*?<\/available_bots>/gi,
  /<system-reminder>[\s\S]*?<\/system-reminder>/gi,
  /<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi,
  /<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi
]

export async function getFileRevision(filePath: string): Promise<string | null> {
  try {
    const info = await stat(filePath)
    return `${Math.trunc(info.mtimeMs)}:${info.size}`
  } catch {
    return null
  }
}

export async function readFilePrefixUtf8(filePath: string, maxBytes = 8192): Promise<string> {
  if (filePath.endsWith('.zst')) {
    try {
      const decoder = createZstdDecompress()
      const done = pipeline(createReadStream(filePath), decoder).catch(() => undefined)
      const chunks: Buffer[] = []
      let remaining = maxBytes
      try {
        for await (const chunk of decoder as AsyncIterable<Buffer>) {
          const part = chunk.subarray(0, remaining)
          chunks.push(part)
          remaining -= part.length
          if (remaining === 0) break
        }
        return Buffer.concat(chunks).toString('utf8')
      } finally {
        decoder.destroy()
        await done
      }
    } catch {
      return ''
    }
  }
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(filePath, 'r')
    const buffer = Buffer.alloc(maxBytes)
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } catch {
    return ''
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/**
 * Reads a UTF-8 JSONL (or zstd-compressed .jsonl.zst) file safely, ignoring any trailing
 * partial JSON line currently being streamed by the source tool.
 */
export async function scanJsonlRecords(
  filePath: string,
  visit: (record: unknown) => void
): Promise<boolean> {
  let visitorFailed = false
  async function consume(chunks: AsyncIterable<Buffer>): Promise<void> {
    let parts: Buffer[] = []
    let bytes = 0
    function finishLine(): void {
      if (bytes && bytes <= MAX_RECORD_BYTES) {
        const line = (parts.length === 1 ? parts[0]! : Buffer.concat(parts)).toString('utf8').trim()
        if (line) {
          let record: unknown
          try {
            record = JSON.parse(line)
          } catch {
            // A live transcript can end with a partial record.
          }
          if (record !== undefined) {
            visitorFailed = true
            visit(record)
            visitorFailed = false
          }
        }
      }
      parts = []
      bytes = 0
    }
    for await (const chunk of chunks) {
      let start = 0
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start)
        const end = newline < 0 ? chunk.length : newline
        bytes += end - start
        if (bytes <= MAX_RECORD_BYTES) parts.push(chunk.subarray(start, end))
        else if (parts.length) parts = []
        if (newline < 0) break
        finishLine()
        start = newline + 1
      }
    }
    finishLine()
  }
  try {
    const input = createReadStream(filePath)
    if (filePath.endsWith('.zst')) await pipeline(input, createZstdDecompress(), consume)
    else await pipeline(input, consume)
  } catch (error) {
    if (visitorFailed) throw error
    return false
  }
  return true
}

// A V8 substring can otherwise keep a multi-megabyte parent string alive.
function detachText(text: string, originalLength: number): string {
  return originalLength > 65536 && text.length < originalLength
    ? Buffer.from(text, 'utf16le').toString('utf16le')
    : text
}

export function sanitizeSessionText(raw: string): {
  readonly text: string
  readonly truncated: boolean
} {
  let cleaned = raw
  const userMsgMatch = cleaned.match(/<user_message>([\s\S]*?)<\/user_message>/i)
  if (userMsgMatch?.[1]) {
    cleaned = userMsgMatch[1]
  } else {
    cleaned = cleaned.replace(/<\/?USER_REQUEST>/gi, '')
    for (const pattern of HIDDEN_BLOCK_PATTERNS) {
      cleaned = cleaned.replace(pattern, '')
    }
  }
  if (cleaned.includes('<mention>')) cleaned = displayStructuredAgentMentions(cleaned)
  cleaned = cleaned.replace(BASE64_DATA_URI_RE, '[embedded binary omitted]')
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim()
  if (cleaned.length > MAX_TURN_CONTENT_CHARS) {
    return {
      text: `${detachText(cleaned.slice(0, MAX_TURN_CONTENT_CHARS), raw.length)}\n\n[truncated]`,
      truncated: true
    }
  }
  return { text: detachText(cleaned, raw.length), truncated: false }
}

export function truncateToolSummary(raw: string, maxChars = MAX_TOOL_OUTPUT_CHARS): string {
  const cleaned = raw.replace(BASE64_DATA_URI_RE, '[binary]').replace(/\s+/g, ' ').trim()
  if (cleaned.length <= maxChars) return detachText(cleaned, raw.length)
  return `${detachText(cleaned.slice(0, maxChars - 1), raw.length)}…`
}

export function deriveSessionTitle(
  explicitTitle: string | null | undefined,
  firstUserText: string | null | undefined,
  updatedAtMs: number
): string {
  const cleanTitle = explicitTitle
    ? sanitizeSessionText(explicitTitle).text.replace(/\s+/g, ' ').trim()
    : ''
  if (cleanTitle && !isGenericUntitled(cleanTitle)) {
    return cleanTitle.length > 96 ? `${cleanTitle.slice(0, 95)}…` : cleanTitle
  }
  const cleanFirst = firstUserText
    ? sanitizeSessionText(firstUserText).text.replace(/\s+/g, ' ').trim()
    : ''
  if (cleanFirst) {
    return cleanFirst.length > 48 ? `${cleanFirst.slice(0, 47)}…` : cleanFirst
  }
  const date = new Date(updatedAtMs || Date.now())
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `Untitled session (${mm}-${dd} ${hh}:${min})`
}

function isGenericUntitled(title: string): boolean {
  const lower = title.toLowerCase()
  return lower === 'new thread' || lower === 'new chat' || lower === 'untitled'
}
