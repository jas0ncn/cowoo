import type {
  ExternalSessionGroupKey,
  ExternalSessionSourceKind,
  SessionSourceKind,
  SessionTranscriptPage
} from '@cowoo/shared'

export interface RawExternalSessionRecord {
  readonly source: ExternalSessionSourceKind
  readonly group: ExternalSessionGroupKey
  readonly sessionId: string
  readonly title: string
  readonly preview: string
  readonly candidatePaths: readonly string[]
  readonly originator?: string | null
  readonly updatedAt: number
  readonly createdAt: number
  readonly turnCount: number
  readonly hasArtifacts: boolean
  readonly transcriptPath?: string | null
}

export interface ReadTranscriptOptions {
  readonly beforeTurn?: number
  readonly limit?: number
  readonly includeToolOutput?: boolean
}

export interface SessionSearchHit {
  readonly turnIndex: number
  readonly role: 'user' | 'assistant'
  readonly snippet: string
  readonly timestamp: number | null
}

export interface ExternalProviderProbeResult {
  readonly available: boolean
  readonly paths: readonly string[]
  readonly error: string | null
}

export interface ExternalSessionProvider {
  readonly group: ExternalSessionGroupKey
  readonly sources: readonly ExternalSessionSourceKind[]
  probeStatus(): Promise<ExternalProviderProbeResult>
  listRawSessions(): Promise<RawExternalSessionRecord[]>
  readTranscript(
    source: ExternalSessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null>
  searchTranscript(
    source: ExternalSessionSourceKind,
    sessionId: string,
    query: string,
    limit?: number
  ): Promise<SessionSearchHit[]>
  searchSessionIdsByText?(query: string, limit?: number): Promise<Set<string>>
  resolveWatchTarget(source: ExternalSessionSourceKind, sessionId: string): Promise<string | null>
}

export interface UnifiedSessionReader {
  readTranscript(
    source: SessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null>
  searchTranscript(
    source: SessionSourceKind,
    sessionId: string,
    query: string,
    limit?: number
  ): Promise<SessionSearchHit[]>
}

export function paginateTurns<T extends { readonly index: number }>(
  turns: readonly T[],
  options?: ReadTranscriptOptions
): {
  readonly slice: T[]
  readonly totalTurns: number
  readonly hasMoreOlder: boolean
  readonly oldestTurnIndex: number | null
} {
  const totalTurns = turns.length
  const limit = Math.max(1, Math.min(options?.limit ?? 30, 200))
  const beforeTurn = options?.beforeTurn
  const eligible =
    typeof beforeTurn === 'number' && Number.isFinite(beforeTurn)
      ? turns.filter((turn) => turn.index < beforeTurn)
      : turns
  const start = Math.max(0, eligible.length - limit)
  const slice = eligible.slice(start)
  return {
    slice,
    totalTurns,
    hasMoreOlder: start > 0,
    oldestTurnIndex: slice[0]?.index ?? null
  }
}

export function searchTurnsInMemory(
  turns: readonly {
    readonly index: number
    readonly role: 'user' | 'assistant'
    readonly content: string
    readonly timestamp: number | null
  }[],
  rawQuery: string,
  limit = 10
): SessionSearchHit[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return []
  const hits: SessionSearchHit[] = []
  for (let i = turns.length - 1; i >= 0 && hits.length < limit; i--) {
    const turn = turns[i]!
    const lower = turn.content.toLowerCase()
    const pos = lower.indexOf(query)
    if (pos === -1) continue
    const start = Math.max(0, pos - 80)
    const end = Math.min(turn.content.length, pos + query.length + 140)
    const prefix = start > 0 ? '…' : ''
    const suffix = end < turn.content.length ? '…' : ''
    hits.push({
      turnIndex: turn.index,
      role: turn.role,
      snippet: `${prefix}${turn.content.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`,
      timestamp: turn.timestamp
    })
  }
  return hits
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(null)
      }
    }, timeoutMs)
    promise.then(
      (value) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(value)
        }
      },
      () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(null)
        }
      }
    )
  })
}
