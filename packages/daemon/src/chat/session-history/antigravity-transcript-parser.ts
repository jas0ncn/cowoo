import type { ReadTranscriptOptions } from './session-provider-contract.js'
import { TranscriptWindow } from './transcript-window.js'
import type { SessionTurnStep } from '@cowoo/shared'
import {
  MAX_TRANSCRIPT_STEPS,
  scanJsonlRecords,
  sanitizeSessionText,
  truncateToolSummary
} from './safe-jsonl-reader.js'

export function parseAntigravityTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.trunc(raw) : Math.trunc(raw * 1000)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

export function parseAntigravityWorkspaceUris(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is string => typeof item === 'string' && item.trim().length > 0
        )
      }
    } catch {
      // Fall through to delimiter split.
    }
  }
  return trimmed
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export async function extractAntigravityTurns(filePath: string, options?: ReadTranscriptOptions) {
  const includeToolOutput = options?.includeToolOutput ?? false
  const turns = new TranscriptWindow(options)
  let omittedSteps = false
  let pendingSteps: SessionTurnStep[] = []
  let pendingTimestamp: number | null = null

  function appendStep(step: SessionTurnStep) {
    if (pendingSteps.length >= MAX_TRANSCRIPT_STEPS) omittedSteps = true
    else pendingSteps.push(step)
  }

  const flushPendingAsAssistant = (content: string, timestamp: number | null) => {
    const { text, truncated } = sanitizeSessionText(content)
    if (!text && pendingSteps.length === 0) return
    turns.push({
      index: turns.length,
      role: 'assistant',
      content: text,
      timestamp: timestamp ?? pendingTimestamp,
      steps: pendingSteps,
      truncated: truncated || omittedSteps
    })
    omittedSteps = false
    pendingSteps = []
    pendingTimestamp = null
  }

  const complete = await scanJsonlRecords(filePath, (raw) => {
    if (!raw || typeof raw !== 'object') return
    const rec = raw as Record<string, unknown>
    const type = String(rec['type'] ?? '').toUpperCase()
    const ts = parseAntigravityTimestampMs(rec['created_at']) || null

    if (type === 'USER_INPUT') {
      if (pendingSteps.length > 0) flushPendingAsAssistant('', pendingTimestamp)
      const content = typeof rec['content'] === 'string' ? rec['content'] : ''
      const { text, truncated } = sanitizeSessionText(content)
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
      return
    }

    if (type === 'PLANNER_RESPONSE') {
      if (typeof rec['thinking'] === 'string' && rec['thinking'].trim()) {
        appendStep({
          kind: 'thinking',
          name: 'Thinking',
          summary: truncateToolSummary(rec['thinking'], 220)
        })
      }
      if (Array.isArray(rec['tool_calls'])) {
        for (const call of rec['tool_calls']) {
          if (!call || typeof call !== 'object') continue
          const c = call as Record<string, unknown>
          const name = String(c['name'] ?? 'tool')
          const args = c['args'] ? truncateToolSummary(JSON.stringify(c['args']), 200) : ''
          appendStep({ kind: 'tool', name, summary: args, status: 'ok' })
        }
      }
      const responseText =
        typeof rec['response'] === 'string'
          ? rec['response']
          : typeof rec['content'] === 'string'
            ? rec['content']
            : ''
      if (responseText.trim()) {
        flushPendingAsAssistant(responseText, ts)
      } else if (ts) {
        pendingTimestamp = ts
      }
      return
    }

    if (type.includes('TOOL') || type.includes('COMMAND') || type.includes('RESULT')) {
      const name = String(rec['tool_name'] ?? rec['name'] ?? type)
      const output =
        includeToolOutput && typeof rec['output'] === 'string'
          ? truncateToolSummary(rec['output'])
          : typeof rec['summary'] === 'string'
            ? truncateToolSummary(rec['summary'], 200)
            : ''
      const status = String(rec['status'] ?? '')
        .toUpperCase()
        .includes('ERR')
        ? 'error'
        : 'ok'
      appendStep({ kind: 'tool', name, summary: output, status })
      if (ts && !pendingTimestamp) pendingTimestamp = ts
    }
  })
  if (!complete) return new TranscriptWindow(options)

  if (pendingSteps.length > 0) {
    flushPendingAsAssistant('', pendingTimestamp)
  }
  return turns
}
