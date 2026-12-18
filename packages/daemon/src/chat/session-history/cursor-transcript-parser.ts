import type { ReadTranscriptOptions } from './session-provider-contract.js'
import { TranscriptWindow } from './transcript-window.js'
import type { SessionTurnStep } from '@cowoo/shared'
import { sqliteTableExists, withReadonlySqlite } from './readonly-sqlite.js'
import {
  MAX_TRANSCRIPT_STEPS,
  scanJsonlRecords,
  sanitizeSessionText,
  truncateToolSummary
} from './safe-jsonl-reader.js'

export function decodeCursorFolderUri(uri: string): string | null {
  if (!uri) return null
  if (!uri.startsWith('file://')) return uri
  try {
    return decodeURIComponent(new URL(uri).pathname)
  } catch {
    return uri.replace(/^file:\/\//, '')
  }
}

export function encodeCursorProjectSlug(folderPath: string): string {
  return folderPath.replace(/^\/+/, '').replace(/[^a-zA-Z0-9._-]/g, '-')
}

function extractCursorContent(
  rawContent: unknown,
  includeToolOutput: boolean
): { readonly text: string; readonly steps: SessionTurnStep[] } {
  if (typeof rawContent === 'string') return { text: rawContent, steps: [] }
  if (!Array.isArray(rawContent)) return { text: '', steps: [] }
  const parts: string[] = []
  const steps: SessionTurnStep[] = []
  for (const item of rawContent) {
    if (!item || typeof item !== 'object') continue
    const block = item as Record<string, unknown>
    const type = String(block['type'] ?? '')
    if (type === 'text' && typeof block['text'] === 'string') {
      parts.push(block['text'])
    } else if (steps.length > MAX_TRANSCRIPT_STEPS) {
      continue
    } else if (type === 'thinking' && typeof block['thinking'] === 'string') {
      steps.push({
        kind: 'thinking',
        name: 'Thinking',
        summary: truncateToolSummary(block['thinking'], 220)
      })
    } else if (type === 'tool_use') {
      const name = String(block['name'] ?? 'tool')
      const summary = block['input'] ? truncateToolSummary(JSON.stringify(block['input']), 200) : ''
      steps.push({ kind: 'tool', name, summary, status: 'ok' })
    } else if (type === 'tool_result' && includeToolOutput) {
      const summary =
        typeof block['content'] === 'string' ? truncateToolSummary(block['content']) : ''
      if (summary && steps.length > 0) {
        const last = steps.at(-1)!
        steps[steps.length - 1] = { ...last, summary }
      }
    }
  }
  return { text: parts.join('\n'), steps }
}

export async function extractCursorJsonlTurns(filePath: string, options?: ReadTranscriptOptions) {
  const includeToolOutput = options?.includeToolOutput ?? false
  const turns = new TranscriptWindow(options)
  const complete = await scanJsonlRecords(filePath, (raw) => {
    if (!raw || typeof raw !== 'object') return
    const rec = raw as Record<string, unknown>
    const role = rec['role'] === 'user' ? 'user' : rec['role'] === 'assistant' ? 'assistant' : null
    if (!role) return
    const msg =
      rec['message'] && typeof rec['message'] === 'object'
        ? (rec['message'] as Record<string, unknown>)
        : rec
    const { text: rawText, steps } = extractCursorContent(msg['content'], includeToolOutput)
    const { text, truncated } = sanitizeSessionText(rawText)
    if (!text && steps.length === 0) return
    const omittedSteps = steps.length > MAX_TRANSCRIPT_STEPS
    if (omittedSteps) steps.length = MAX_TRANSCRIPT_STEPS
    const ts = typeof rec['timestamp'] === 'number' ? rec['timestamp'] : null
    turns.push({
      index: turns.length,
      role,
      content: text,
      timestamp: ts,
      steps,
      truncated: truncated || omittedSteps
    })
  })
  if (!complete) return new TranscriptWindow(options)
  return turns
}

export function readCursorDiskKvTurns(
  stateDbPath: string,
  composerId: string,
  options?: ReadTranscriptOptions
): TranscriptWindow {
  const turns = withReadonlySqlite(stateDbPath, (db) => {
    if (!sqliteTableExists(db, 'cursorDiskKV')) return new TranscriptWindow(options)
    const composerRow = db
      .prepare('SELECT value FROM cursorDiskKV WHERE key = ?')
      .get(`composerData:${composerId}`) as { value?: string | Uint8Array } | undefined
    if (!composerRow?.value) return new TranscriptWindow(options)
    const rawStr =
      typeof composerRow.value === 'string'
        ? composerRow.value
        : Buffer.from(composerRow.value).toString('utf8')
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(rawStr) as Record<string, unknown>
    } catch {
      return new TranscriptWindow(options)
    }
    const headers = Array.isArray(parsed['fullConversationHeadersOnly'])
      ? (parsed['fullConversationHeadersOnly'] as Array<Record<string, unknown>>)
      : []
    const result = new TranscriptWindow(options)
    const stmt = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?')
    for (const h of headers) {
      const bubbleId = typeof h['bubbleId'] === 'string' ? h['bubbleId'] : ''
      if (!bubbleId) continue
      const bubbleRow = stmt.get(`bubbleId:${composerId}:${bubbleId}`) as
        | { value?: string | Uint8Array }
        | undefined
      if (!bubbleRow?.value) continue
      const bubbleStr =
        typeof bubbleRow.value === 'string'
          ? bubbleRow.value
          : Buffer.from(bubbleRow.value).toString('utf8')
      try {
        const bubble = JSON.parse(bubbleStr) as Record<string, unknown>
        const bubbleType = Number(bubble['type'] ?? h['type'] ?? 0)
        const role = bubbleType === 1 ? 'user' : bubbleType === 2 ? 'assistant' : null
        if (!role) continue
        const rawText = typeof bubble['text'] === 'string' ? bubble['text'] : ''
        const { text, truncated } = sanitizeSessionText(rawText)
        if (!text) continue
        result.push({
          index: result.length,
          role,
          content: text,
          timestamp: typeof bubble['createdAt'] === 'number' ? bubble['createdAt'] : null,
          steps: [],
          truncated
        })
      } catch {
        // Skip malformed bubble entry.
      }
    }
    return result
  })
  return turns ?? new TranscriptWindow(options)
}
