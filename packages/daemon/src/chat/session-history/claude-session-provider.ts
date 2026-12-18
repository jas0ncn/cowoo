import { TranscriptWindow } from './transcript-window.js'
import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import {
  formatSessionRefKey,
  type ExternalSessionSourceKind,
  type SessionTranscriptPage,
  type SessionTurnStep
} from '@cowoo/shared'
import {
  deriveSessionTitle,
  getFileRevision,
  readFilePrefixUtf8,
  MAX_TRANSCRIPT_STEPS,
  scanJsonlRecords,
  sanitizeSessionText,
  truncateToolSummary
} from './safe-jsonl-reader.js'
import {
  searchTurnsInMemory,
  type ExternalProviderProbeResult,
  type ExternalSessionProvider,
  type RawExternalSessionRecord,
  type ReadTranscriptOptions,
  type SessionSearchHit
} from './session-provider-contract.js'

export interface ClaudeProviderOptions {
  readonly claudeProjectsDir?: string
}

function parseTimestamp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw)
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function extractClaudeMessage(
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
      const content =
        typeof block['content'] === 'string'
          ? block['content']
          : Array.isArray(block['content'])
            ? JSON.stringify(block['content'])
            : ''
      if (content && steps.length > 0) {
        const last = steps.at(-1)!
        steps[steps.length - 1] = { ...last, summary: truncateToolSummary(content) }
      }
    }
  }
  return { text: parts.join('\n'), steps }
}

async function extractClaudeTurns(filePath: string, options?: ReadTranscriptOptions) {
  const includeToolOutput = options?.includeToolOutput ?? false
  const turns = new TranscriptWindow(options)
  let cwd: string | null = null
  let title = ''

  const complete = await scanJsonlRecords(filePath, (raw) => {
    if (!raw || typeof raw !== 'object') return
    const rec = raw as Record<string, unknown>
    if (rec['isSidechain'] === true) return
    if (!cwd && typeof rec['cwd'] === 'string' && rec['cwd'].trim()) {
      cwd = rec['cwd'].trim()
    }
    if (rec['type'] === 'summary' && typeof rec['summary'] === 'string' && rec['summary'].trim()) {
      title = rec['summary'].trim()
      return
    }
    const role = rec['type'] === 'user' ? 'user' : rec['type'] === 'assistant' ? 'assistant' : null
    if (!role) return
    const messageObj =
      rec['message'] && typeof rec['message'] === 'object'
        ? (rec['message'] as Record<string, unknown>)
        : rec
    const { text: rawText, steps } = extractClaudeMessage(messageObj['content'], includeToolOutput)
    const { text, truncated } = sanitizeSessionText(rawText)
    if (!text && steps.length === 0) return
    const omittedSteps = steps.length > MAX_TRANSCRIPT_STEPS
    if (omittedSteps) steps.length = MAX_TRANSCRIPT_STEPS
    turns.push({
      index: turns.length,
      role,
      content: text,
      timestamp: parseTimestamp(rec['timestamp']),
      steps,
      truncated: truncated || omittedSteps
    })
  })
  if (!complete) return { turns: new TranscriptWindow(options), cwd: null, title: '' }
  return { turns, cwd, title }
}

export class ClaudeSessionProvider implements ExternalSessionProvider {
  readonly group = 'claude' as const
  readonly sources = ['claude'] as const
  private readonly projectsDir: string
  private readonly pathBySessionId = new Map<string, string>()

  constructor(options: ClaudeProviderOptions = {}) {
    this.projectsDir = options.claudeProjectsDir ?? join(homedir(), '.claude', 'projects')
  }

  async probeStatus(): Promise<ExternalProviderProbeResult> {
    return {
      available: existsSync(this.projectsDir),
      paths: [this.projectsDir],
      error: null
    }
  }

  private async scanSessionFiles(): Promise<Array<{ sessionId: string; filePath: string }>> {
    if (!existsSync(this.projectsDir)) return []
    const files: Array<{ sessionId: string; filePath: string }> = []
    const projectDirs = await readdir(this.projectsDir, { withFileTypes: true }).catch(() => [])
    for (const dir of projectDirs) {
      if (!dir.isDirectory()) continue
      const fullDir = join(this.projectsDir, dir.name)
      const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
        // Skip Claude subagent sidechain files (agent-*.jsonl).
        if (entry.name.startsWith('agent-')) continue
        const sessionId = basename(entry.name, '.jsonl')
        const filePath = join(fullDir, entry.name)
        this.pathBySessionId.set(sessionId, filePath)
        files.push({ sessionId, filePath })
      }
    }
    return files
  }

  async listRawSessions(): Promise<RawExternalSessionRecord[]> {
    const files = await this.scanSessionFiles()
    const results: RawExternalSessionRecord[] = []

    for (const { sessionId, filePath } of files) {
      const info = await stat(filePath).catch(() => null)
      if (!info || info.size === 0) continue
      const prefix = await readFilePrefixUtf8(filePath, 12_288)
      if (!prefix.trim()) continue

      let cwd: string | null = null
      let explicitTitle = ''
      let firstUser = ''
      let isSidechain = false
      let validEvents = 0

      for (const line of prefix.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const rec = JSON.parse(trimmed) as Record<string, unknown>
          if (rec['isSidechain'] === true) {
            isSidechain = true
            break
          }
          if (!cwd && typeof rec['cwd'] === 'string' && rec['cwd'].trim()) {
            cwd = rec['cwd'].trim()
          }
          if (rec['type'] === 'summary' && typeof rec['summary'] === 'string') {
            explicitTitle = rec['summary']
          }
          if (rec['type'] === 'user' || rec['type'] === 'assistant') {
            validEvents += 1
            if (!firstUser && rec['type'] === 'user') {
              const msg =
                rec['message'] && typeof rec['message'] === 'object'
                  ? (rec['message'] as Record<string, unknown>)
                  : rec
              firstUser = extractClaudeMessage(msg['content'], false).text
            }
          }
        } catch {
          // Ignore truncated line at end of 12KB prefix buffer.
        }
      }

      if (isSidechain || (validEvents === 0 && !explicitTitle)) continue
      const updatedAt = Math.trunc(info.mtimeMs)
      const createdAt = Math.trunc(info.birthtimeMs || info.mtimeMs)
      results.push({
        source: 'claude',
        group: 'claude',
        sessionId,
        title: deriveSessionTitle(explicitTitle, firstUser, updatedAt),
        preview: sanitizeSessionText(firstUser).text.replace(/\s+/g, ' ').slice(0, 180),
        candidatePaths: cwd ? [cwd] : [],
        updatedAt,
        createdAt,
        turnCount: Math.max(1, validEvents),
        hasArtifacts: false,
        transcriptPath: filePath
      })
    }
    return results
  }

  private async resolveFilePath(sessionId: string): Promise<string | null> {
    const cached = this.pathBySessionId.get(sessionId)
    if (cached && existsSync(cached)) return cached
    await this.scanSessionFiles()
    return this.pathBySessionId.get(sessionId) ?? null
  }

  async readTranscript(
    _source: ExternalSessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null> {
    const filePath = await this.resolveFilePath(sessionId)
    if (!filePath) return null
    const info = await stat(filePath).catch(() => null)
    const { turns, cwd, title } = await extractClaudeTurns(filePath, options)
    if (turns.length === 0) return null
    const page = turns.page()
    const updatedAt = Math.trunc(info?.mtimeMs ?? turns.last?.timestamp ?? Date.now())
    const createdAt = Math.trunc(info?.birthtimeMs ?? turns.firstTimestamp ?? updatedAt)
    const revision = (await getFileRevision(filePath)) ?? `${updatedAt}:${turns.length}`
    const firstUser = turns.firstUser ?? ''

    return {
      summary: {
        source: 'claude',
        group: 'claude',
        sessionId,
        sessionKey: formatSessionRefKey({ source: 'claude', sessionId }),
        title: deriveSessionTitle(title, firstUser, updatedAt),
        preview: turns.last?.content.slice(0, 180) ?? '',
        cwd,
        projectId: null,
        updatedAt,
        createdAt,
        turnCount: turns.length,
        hasArtifacts: false,
        available: true,
        archived: false
      },
      turns: page.slice,
      totalTurns: page.totalTurns,
      hasMoreOlder: page.hasMoreOlder,
      oldestTurnIndex: page.oldestTurnIndex,
      artifacts: [],
      revision
    }
  }

  async searchTranscript(
    source: ExternalSessionSourceKind,
    sessionId: string,
    query: string,
    limit = 10
  ): Promise<SessionSearchHit[]> {
    const page = await this.readTranscript(source, sessionId, { limit: 200 })
    if (!page) return []
    return searchTurnsInMemory(page.turns, query, limit)
  }

  async resolveWatchTarget(
    _source: ExternalSessionSourceKind,
    sessionId: string
  ): Promise<string | null> {
    return this.resolveFilePath(sessionId)
  }
}
