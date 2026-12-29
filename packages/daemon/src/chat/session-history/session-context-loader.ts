import type { DatabaseSync } from 'node:sqlite'
import {
  WOO_THREAD_ID,
  formatSessionRefKey,
  MAX_SESSION_MENTIONS_PER_MESSAGE,
  mentionName,
  parseSessionRefKey,
  workspaceMentions,
  type SessionRef,
  type SessionTranscriptPage,
  type SessionTurn
} from '@cowoo/shared'
import type { ExternalSessionSettingsStore } from '../../settings/external-session-settings-store.js'
import type { SessionIndexService } from './session-index-service.js'
import {
  HandoffSessionContext,
  type HandoffToolOutputApproval,
  type SessionContextCaller
} from './handoff-session-context.js'

export const INLINE_SESSION_CHAR_THRESHOLD = 4000
const SUMMARY_RECENT_TURNS = 4
const NESTED_REFERENCED_BLOCK_RE = /<referenced_session\b[^>]*>[\s\S]*?<\/referenced_session>/gi

export interface ExtractedSessionMention {
  readonly ref: SessionRef
  readonly sessionKey: string
  readonly titleSnapshot: string
}

export function extractUniqueSessionMentions(
  content: string,
  activeThreadId: string
): ExtractedSessionMention[] {
  const selfKey = formatSessionRefKey({ source: 'cowoo', sessionId: activeThreadId })
  const seen = new Set<string>()
  const result: ExtractedSessionMention[] = []
  for (const { mention } of workspaceMentions(content)) {
    if (mention.kind !== 'session') continue
    const ref = parseSessionRefKey(mention.path)
    if (!ref) continue
    const sessionKey = formatSessionRefKey(ref)
    if (sessionKey === selfKey || seen.has(sessionKey)) continue
    seen.add(sessionKey)
    result.push({
      ref,
      sessionKey,
      titleSnapshot: mentionName(mention)
    })
  }
  return result
}

/**
 * Strips any nested <referenced_session> blocks so reading session B never recursively expands
 * session C (strict Depth = 1 invariant).
 */
export function stripNestedReferencedSessions(text: string): string {
  return text.replace(NESTED_REFERENCED_BLOCK_RE, '[nested session reference omitted]').trim()
}

function formatTurnsAsDialogue(turns: readonly SessionTurn[]): string {
  return turns
    .map((turn) => {
      const speaker = turn.role === 'user' ? 'User' : 'Assistant'
      const body = stripNestedReferencedSessions(turn.content)
      const stepNote =
        turn.steps.length > 0
          ? ` [${turn.steps
              .map((s) => s.name)
              .slice(0, 6)
              .join(', ')}]`
          : ''
      return `[Turn ${turn.index + 1} · ${speaker}]${stepNote}\n${body || '(no text)'}`
    })
    .join('\n\n')
}

export function formatReferencedSessionBlock(page: SessionTranscriptPage): string {
  const { summary, turns, totalTurns } = page
  const fullDialogue = formatTurnsAsDialogue(turns)
  const headerAttrs = `ref="${summary.sessionKey}" source="${summary.source}" title="${summary.title.replace(/"/g, '&quot;')}" total_turns="${totalTurns}"`

  if (fullDialogue.length <= INLINE_SESSION_CHAR_THRESHOLD && !page.hasMoreOlder) {
    return [
      `<referenced_session ${headerAttrs} mode="inline">`,
      fullDialogue,
      '</referenced_session>'
    ].join('\n')
  }

  const recentTurns = turns.slice(-SUMMARY_RECENT_TURNS)
  const recentDialogue = formatTurnsAsDialogue(recentTurns)
  const truncatedRecent =
    recentDialogue.length > INLINE_SESSION_CHAR_THRESHOLD
      ? `${recentDialogue.slice(0, INLINE_SESSION_CHAR_THRESHOLD)}\n[summary truncated; run \`cowoo session read "${summary.sessionKey}"\` for full turns]`
      : recentDialogue

  return [
    `<referenced_session ${headerAttrs} mode="summary">`,
    `Showing latest ${recentTurns.length} of ${totalTurns} turns. Run \`cowoo session read "${summary.sessionKey}"\` or \`cowoo session search "${summary.sessionKey}" "<query>"\` to inspect earlier turns on demand.`,
    '',
    truncatedRecent,
    '</referenced_session>'
  ].join('\n')
}

export class SessionContextService {
  private readonly handoff: HandoffSessionContext

  constructor(
    private readonly db: DatabaseSync,
    private readonly indexService: SessionIndexService,
    private readonly settingsStore: ExternalSessionSettingsStore
  ) {
    this.handoff = new HandoffSessionContext(db, indexService)
  }

  setToolOutputApprovalRequester(requester: HandoffToolOutputApproval): void {
    this.handoff.setToolOutputApprovalRequester(requester)
  }

  async validateAndRecordThreadReferences(
    threadId: string,
    content: string
  ): Promise<ExtractedSessionMention[]> {
    const mentions = extractUniqueSessionMentions(content, threadId)
    if (mentions.length === 0) return []
    if (mentions.length > MAX_SESSION_MENTIONS_PER_MESSAGE) {
      throw new Error(
        `You can reference up to ${MAX_SESSION_MENTIONS_PER_MESSAGE} sessions per message.`
      )
    }

    const missing: string[] = []
    const verified: Array<{ mention: ExtractedSessionMention; revision: string; title: string }> =
      []
    for (const mention of mentions) {
      const page = await this.indexService.readTranscript(
        mention.ref.source,
        mention.ref.sessionId,
        { limit: 1 }
      )
      if (!page) {
        missing.push(mention.titleSnapshot)
      } else {
        verified.push({
          mention,
          revision: page.revision,
          title: page.summary.title || mention.titleSnapshot
        })
      }
    }

    if (missing.length > 0) {
      throw new Error(
        `Referenced session is no longer available on disk: ${missing.join(', ')}. Please remove it before sending.`
      )
    }

    const now = Date.now()
    const upsert = this.db.prepare(
      `INSERT INTO thread_referenced_sessions
         (thread_id, session_key, source, title_snapshot, last_referenced_at, last_synced_revision)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(thread_id, session_key) DO UPDATE SET
         title_snapshot = excluded.title_snapshot,
         last_referenced_at = excluded.last_referenced_at,
         last_synced_revision = excluded.last_synced_revision`
    )
    for (const item of verified) {
      upsert.run(
        threadId,
        item.mention.sessionKey,
        item.mention.ref.source,
        item.title,
        now,
        item.revision
      )
    }
    return mentions
  }

  async buildPromptContextForMessage(threadId: string, content: string): Promise<string> {
    const mentions = extractUniqueSessionMentions(content, threadId)
    if (mentions.length === 0) return ''
    const blocks: string[] = []
    for (const mention of mentions.slice(0, MAX_SESSION_MENTIONS_PER_MESSAGE)) {
      // A Woo prompt can also contain quoted text that the owner did not reference.
      if (threadId === WOO_THREAD_ID && !this.hasReference(threadId, mention.sessionKey)) continue
      const page = await this.indexService.readTranscript(
        mention.ref.source,
        mention.ref.sessionId,
        { limit: 60 }
      )
      if (!page) continue
      blocks.push(formatReferencedSessionBlock(page))
    }
    if (blocks.length === 0) return ''
    return [
      'Referenced Session Context (live read-only snapshot from source; Depth = 1, never recursively expanded):',
      ...blocks
    ].join('\n\n')
  }

  hasAuthorizedSessionsForThread(threadId: string): boolean {
    if (threadId !== WOO_THREAD_ID && this.settingsStore.get().accessPolicy === 'project_search')
      return true
    const row = this.db
      .prepare('SELECT 1 FROM thread_referenced_sessions WHERE thread_id = ? LIMIT 1')
      .get(threadId)
    return (
      Boolean(row) || (threadId !== WOO_THREAD_ID && this.handoff.hasHandoffForThread(threadId))
    )
  }

  private hasReference(threadId: string, sessionKey: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM thread_referenced_sessions WHERE thread_id = ? AND session_key = ?')
        .get(threadId, sessionKey)
    )
  }

  private async isSessionAuthorized(
    caller: SessionContextCaller,
    ref: SessionRef
  ): Promise<boolean> {
    const sessionKey = formatSessionRefKey(ref)
    const selfKey = formatSessionRefKey({ source: 'cowoo', sessionId: caller.threadId })
    if (sessionKey === selfKey) return false

    if (this.hasReference(caller.threadId, sessionKey)) return true
    if (caller.threadId === WOO_THREAD_ID) return false

    if (this.settingsStore.get().accessPolicy === 'project_search') {
      return this.indexService.isSessionAccessibleForProjectSearch(
        caller.projectId,
        ref.source,
        ref.sessionId
      )
    }
    return false
  }

  async executeReadSessionContext(
    caller: SessionContextCaller,
    input: {
      readonly session_ref: string
      readonly mode: 'outline' | 'recent' | 'range'
      readonly start_turn?: number
      readonly limit?: number
      readonly include_tool_output?: boolean
    }
  ): Promise<{ readonly ok: boolean; readonly text: string }> {
    if (caller.threadId !== WOO_THREAD_ID && input.session_ref.startsWith('handoff:')) {
      return this.handoff.executeRead(caller, input)
    }
    const ref = parseSessionRefKey(input.session_ref)
    if (!ref) {
      return {
        ok: false,
        text: `Invalid session_ref format: "${input.session_ref}". Expected "<source>:<sessionId>".`
      }
    }
    if (ref.source === 'cowoo' && ref.sessionId === caller.threadId) {
      return { ok: false, text: 'Cannot read the active thread itself via `cowoo session read`.' }
    }
    const allowed = await this.isSessionAuthorized(caller, ref)
    if (!allowed) {
      return {
        ok: false,
        text: `Access denied for session "${input.session_ref}". Only sessions explicitly @-referenced in this thread are readable under the current policy.`
      }
    }

    const limit = Math.max(1, Math.min(input.limit ?? 12, 40))
    const startIndex = Math.max(0, (input.start_turn ?? 1) - 1)
    const page = await this.indexService.readTranscript(ref.source, ref.sessionId, {
      ...(input.mode === 'range' ? { beforeTurn: startIndex + limit, limit } : { limit: 200 }),
      includeToolOutput: input.include_tool_output ?? false
    })
    if (!page) {
      return { ok: false, text: `Session "${input.session_ref}" is no longer available on disk.` }
    }

    if (input.mode === 'outline') {
      const outline = page.turns
        .map((t) => {
          const text = stripNestedReferencedSessions(t.content).replace(/\s+/g, ' ').slice(0, 140)
          return `- Turn ${t.index + 1} (${t.role}): ${text || '(tool steps only)'}`
        })
        .join('\n')
      return {
        ok: true,
        text: `Session "${page.summary.title}" (${page.summary.source}, ${page.totalTurns} turns):\n${outline}`
      }
    }

    let selected: SessionTurn[]
    if (input.mode === 'range') {
      selected = page.turns.filter(
        (turn) => turn.index >= startIndex && turn.index < startIndex + limit
      )
    } else {
      selected = page.turns.slice(-limit)
    }

    return {
      ok: true,
      text: `Session "${page.summary.title}" (${page.summary.source}, showing ${selected.length}/${page.totalTurns} turns):\n\n${formatTurnsAsDialogue(selected)}`
    }
  }

  async executeSearchSessionContext(
    caller: SessionContextCaller,
    input: { readonly session_ref: string; readonly query: string; readonly limit?: number }
  ): Promise<{ readonly ok: boolean; readonly text: string }> {
    if (caller.threadId !== WOO_THREAD_ID && input.session_ref.startsWith('handoff:')) {
      return this.handoff.executeSearch(caller, input)
    }
    const ref = parseSessionRefKey(input.session_ref)
    if (!ref) {
      return { ok: false, text: `Invalid session_ref format: "${input.session_ref}".` }
    }
    if (ref.source === 'cowoo' && ref.sessionId === caller.threadId) {
      return {
        ok: false,
        text: 'Cannot search the active thread itself via `cowoo session search`.'
      }
    }
    const allowed = await this.isSessionAuthorized(caller, ref)
    if (!allowed) {
      return {
        ok: false,
        text: `Access denied for session "${input.session_ref}". Only sessions explicitly @-referenced in this thread are searchable under the current policy.`
      }
    }

    const hits = await this.indexService.searchTranscript(
      ref.source,
      ref.sessionId,
      input.query,
      Math.max(1, Math.min(input.limit ?? 10, 25))
    )
    if (hits.length === 0) {
      return {
        ok: true,
        text: `No matches for "${input.query}" in session "${input.session_ref}".`
      }
    }
    const formatted = hits
      .map(
        (hit) =>
          `- Turn ${hit.turnIndex + 1} (${hit.role}): ${stripNestedReferencedSessions(hit.snippet)}`
      )
      .join('\n')
    return {
      ok: true,
      text: `Found ${hits.length} match(es) for "${input.query}" in "${input.session_ref}":\n${formatted}`
    }
  }
}
