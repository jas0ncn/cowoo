import type { ReadTranscriptOptions } from './session-provider-contract.js'
import { TranscriptWindow } from './transcript-window.js'
import { TranscriptToolResults } from './transcript-tool-results.js'
import type { SessionTurnStep } from '@cowoo/shared'
import {
  MAX_TRANSCRIPT_STEPS,
  scanJsonlRecords,
  sanitizeSessionText,
  truncateToolSummary
} from './safe-jsonl-reader.js'

export function parseCodexTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.trunc(raw) : Math.trunc(raw * 1000)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function extractMessageContentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const block = part as Record<string, unknown>
    if (typeof block['text'] === 'string') {
      parts.push(block['text'])
    } else if (typeof block['output_text'] === 'string') {
      parts.push(block['output_text'])
    } else if (typeof block['input_text'] === 'string') {
      parts.push(block['input_text'])
    }
  }
  return parts.join('\n')
}

export async function extractCodexTurns(filePath: string, options?: ReadTranscriptOptions) {
  const tools = new TranscriptToolResults(options?.includeToolOutput ?? false)
  const turns = new TranscriptWindow(options)
  let omittedSteps = false
  let pendingSteps: SessionTurnStep[] = []
  let pendingTs: number | null = null

  function appendStep(step: SessionTurnStep) {
    if (pendingSteps.length >= MAX_TRANSCRIPT_STEPS) omittedSteps = true
    else pendingSteps.push(step)
  }

  const flushAssistant = (textRaw: string, ts: number | null) => {
    const { text, truncated } = sanitizeSessionText(textRaw)
    if (!text && pendingSteps.length === 0) return
    turns.push({
      index: turns.length,
      role: 'assistant',
      content: text,
      timestamp: ts ?? pendingTs,
      steps: pendingSteps,
      truncated: truncated || omittedSteps
    })
    omittedSteps = false
    pendingSteps = []
    pendingTs = null
  }

  const complete = await scanJsonlRecords(filePath, (raw) => {
    if (!raw || typeof raw !== 'object') return
    const rec = raw as Record<string, unknown>
    const ts = parseCodexTimestampMs(rec['timestamp']) || null
    const recType = String(rec['type'] ?? '')

    if (recType === 'response_item' && rec['payload'] && typeof rec['payload'] === 'object') {
      const payload = rec['payload'] as Record<string, unknown>
      const pType = String(payload['type'] ?? '')
      if (pType === 'message') {
        const role = String(payload['role'] ?? '')
        const rawText = extractMessageContentText(payload['content'])
        if (role === 'user') {
          if (pendingSteps.length > 0) flushAssistant('', pendingTs)
          const { text, truncated } = sanitizeSessionText(rawText)
          if (text) {
            turns.push({
              index: turns.length,
              role: 'user',
              content: text,
              timestamp: ts,
              steps: [],
              truncated
            })
          }
        } else if (role === 'assistant') {
          flushAssistant(rawText, ts)
        }
      } else if (pType === 'function_call' || pType === 'custom_tool_call') {
        const name = String(payload['name'] ?? 'tool')
        const args =
          typeof payload['arguments'] === 'string'
            ? truncateToolSummary(payload['arguments'], 200)
            : ''
        appendStep(tools.start(payload['call_id'], name, args))
        if (ts && !pendingTs) pendingTs = ts
      } else if (pType === 'function_call_output' || pType === 'custom_tool_call_output') {
        tools.finish(payload['call_id'], payload['output'])
      } else if (pType === 'reasoning') {
        const summary = extractMessageContentText(payload['summary'])
        if (summary) {
          appendStep({
            kind: 'thinking',
            name: 'Reasoning',
            summary: truncateToolSummary(summary, 220)
          })
        }
      }
      return
    }

    if (recType === 'event_msg' && rec['payload'] && typeof rec['payload'] === 'object') {
      const payload = rec['payload'] as Record<string, unknown>
      const pType = String(payload['type'] ?? '')
      if (pType === 'user_message' && typeof payload['message'] === 'string') {
        const { text, truncated } = sanitizeSessionText(payload['message'])
        if (text && turns.last?.content !== text) {
          turns.push({
            index: turns.length,
            role: 'user',
            content: text,
            timestamp: ts,
            steps: [],
            truncated
          })
        }
      } else if (pType === 'agent_message' && typeof payload['message'] === 'string') {
        const cleaned = sanitizeSessionText(payload['message']).text
        if (cleaned && turns.last?.content !== cleaned) {
          flushAssistant(payload['message'], ts)
        }
      }
    }
  })
  if (!complete) return new TranscriptWindow(options)

  if (pendingSteps.length > 0) {
    flushAssistant('', pendingTs)
  }
  return turns
}
