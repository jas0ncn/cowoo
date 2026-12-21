import {
  externalSourceToGroup,
  type ExternalSessionSourceKind,
  type SessionTranscriptPage
} from '@cowoo/shared'
import {
  searchTurnsInMemory,
  withTimeout,
  type ExternalSessionProvider,
  type ReadTranscriptOptions,
  type SessionSearchHit
} from './session-provider-contract.js'
import { redactHandoffText } from './handoff-session-output.js'

const HANDOFF_TRANSCRIPT_TIMEOUT_MS = 8_000

function handoffSourceForEngine(engine: string): ExternalSessionSourceKind | null {
  if (engine === 'claude') return 'claude'
  if (engine === 'codex') return 'codex'
  if (engine === 'cursor') return 'cursor'
  if (engine === 'antigravity') return 'antigravity-ide'
  return null
}

function providerForEngine(
  providers: readonly ExternalSessionProvider[],
  engine: string
): {
  readonly provider: ExternalSessionProvider
  readonly source: ExternalSessionSourceKind
} | null {
  const source = handoffSourceForEngine(engine)
  if (!source) return null
  const group = externalSourceToGroup(source)
  const provider = providers.find((item) => item.group === group)
  return provider ? { provider, source } : null
}

export async function readHandoffTranscriptFromProviders(
  providers: readonly ExternalSessionProvider[],
  engine: string,
  nativeSessionId: string,
  options?: ReadTranscriptOptions
): Promise<SessionTranscriptPage | null> {
  const match = providerForEngine(providers, engine)
  if (!match) return null
  const page = await withTimeout(
    match.provider.readTranscript(match.source, nativeSessionId, options),
    HANDOFF_TRANSCRIPT_TIMEOUT_MS
  )
  return page ?? null
}

export async function searchHandoffTranscriptFromProviders(
  providers: readonly ExternalSessionProvider[],
  engine: string,
  nativeSessionId: string,
  query: string,
  limit = 10
): Promise<SessionSearchHit[] | null> {
  const page = await readHandoffTranscriptFromProviders(providers, engine, nativeSessionId, {
    limit: 200,
    includeToolOutput: false
  })
  if (!page) {
    return null
  }
  // Redact before matching and clipping so snippets cannot lose the sensitive field prefix.
  return searchTurnsInMemory(
    page.turns.map((turn) => ({ ...turn, content: redactHandoffText(turn.content) })),
    query,
    limit
  )
}
