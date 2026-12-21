import type { DatabaseSync } from 'node:sqlite'
import {
  loadAgentHandoffByRef,
  type AgentHandoffRow
} from '../../coordinator/turns/agent-session-handoff.js'
import type { SessionIndexService } from './session-index-service.js'
import {
  readHandoffTranscriptFromProviders,
  searchHandoffTranscriptFromProviders
} from './handoff-transcript-reader.js'
import { formatHandoffOutline, formatHandoffTurns } from './handoff-session-output.js'

export interface SessionContextCaller {
  readonly projectId: string
  readonly threadId: string
  readonly agentId?: string
  readonly sourceMessageId?: string
}

export interface HandoffToolOutputApprovalRequest {
  readonly threadId: string
  readonly messageId: string
  readonly agentId: string
  readonly title: string
  readonly action: string
  readonly detail: string
  readonly options: Array<{
    readonly id: string
    readonly label: string
    readonly kind: 'allow_once' | 'allow_session' | 'deny'
  }>
  readonly signal?: AbortSignal
}

export type HandoffToolOutputApproval = (
  request: HandoffToolOutputApprovalRequest
) => Promise<'allow_once' | 'allow_always' | 'deny'>

function handoffRefToken(raw: string): string | null {
  if (!raw.startsWith('handoff:')) return null
  const token = raw.slice('handoff:'.length)
  return token.length > 0 && !token.includes(':') ? token : null
}

export class HandoffSessionContext {
  private toolOutputApproval?: HandoffToolOutputApproval

  constructor(
    private readonly db: DatabaseSync,
    private readonly indexService: SessionIndexService
  ) {}

  setToolOutputApprovalRequester(requester: HandoffToolOutputApproval): void {
    this.toolOutputApproval = requester
  }

  hasHandoffForThread(threadId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM agent_session_handoffs
         WHERE thread_id = ? AND status IN ('pending', 'confirmed', 'completed') LIMIT 1`
      )
      .get(threadId)
    return Boolean(row)
  }

  private isAuthorized(caller: SessionContextCaller, handoff: AgentHandoffRow): boolean {
    if (!caller.agentId || !handoff.agentId) return false
    if (
      handoff.projectId !== caller.projectId ||
      handoff.threadId !== caller.threadId ||
      handoff.agentId !== caller.agentId
    ) {
      return false
    }
    if (handoff.status === 'pending') {
      return handoff.turnId === caller.sourceMessageId
    }
    const row = this.db
      .prepare(
        `WITH RECURSIVE lineage(id, seq, engine, sid) AS (
           SELECT NULL, NULL, engine, native_session_id FROM thread_agent_sessions
             WHERE thread_id = ? AND agent_id = ?
           UNION
           SELECT h.id, h.rowid, h.previous_engine, h.previous_native_session_id
             FROM lineage l JOIN agent_session_handoffs h
               ON h.next_engine = l.engine AND h.next_native_session_id = l.sid
             WHERE h.thread_id = ? AND h.agent_id = ? AND h.project_id = ?
               AND h.status IN ('confirmed', 'completed') AND (l.seq IS NULL OR h.rowid < l.seq)
         ) SELECT 1 FROM lineage WHERE id = ? LIMIT 1`
      )
      .get(
        caller.threadId,
        caller.agentId,
        caller.threadId,
        caller.agentId,
        caller.projectId,
        handoff.id
      )
    return Boolean(row)
  }

  private async approveCrossEngineToolOutput(
    caller: SessionContextCaller,
    handoff: AgentHandoffRow
  ): Promise<{ readonly allowed: boolean; readonly message?: string }> {
    // Settings can change while a turn is running. Use its pending or confirmed engine.
    const active = this.db
      .prepare(`SELECT next_engine AS engine FROM agent_session_handoffs
      WHERE thread_id = ? AND agent_id = ? AND turn_id = ? AND status = 'pending'
      UNION ALL SELECT engine FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ? LIMIT 1`)
      .get(
        caller.threadId,
        handoff.agentId,
        caller.sourceMessageId ?? '',
        caller.threadId,
        handoff.agentId
      )
    if (active?.engine === handoff.previousEngine) {
      return { allowed: true }
    }
    if (!this.toolOutputApproval || !caller.agentId || !caller.sourceMessageId) {
      return {
        allowed: false,
        message:
          'Tool output from a previous engine provider requires explicit user confirmation. Retry without --include-tool-output to read visible dialogue and tool names, or ask the user to confirm.'
      }
    }
    const decision = await this.toolOutputApproval({
      threadId: caller.threadId,
      messageId: caller.sourceMessageId,
      agentId: caller.agentId,
      title: 'Allow reading previous engine tool output?',
      action: 'read_handoff_tool_output',
      detail: `The current agent asked for tool output recorded by ${handoff.previousEngineName}. It may contain local code or terminal output.`,
      options: [
        { id: 'allow_once', label: 'Allow once', kind: 'allow_once' },
        { id: 'deny', label: 'Deny', kind: 'deny' }
      ],
      signal: AbortSignal.timeout(120_000)
    })
    if (decision !== 'allow_once' && decision !== 'allow_always') {
      return {
        allowed: false,
        message:
          'The user declined access to previous engine tool output. Continue with Cowoo thread history and visible dialogue.'
      }
    }
    return { allowed: true }
  }

  async executeRead(
    caller: SessionContextCaller,
    input: {
      readonly session_ref: string
      readonly mode: 'outline' | 'recent' | 'range'
      readonly start_turn?: number
      readonly limit?: number
      readonly include_tool_output?: boolean
    }
  ): Promise<{ readonly ok: boolean; readonly text: string }> {
    const token = handoffRefToken(input.session_ref)
    if (!token) return { ok: false, text: `Invalid session_ref format: "${input.session_ref}".` }
    const handoff = loadAgentHandoffByRef(this.db, token)
    if (!handoff) {
      return { ok: false, text: `Session "${input.session_ref}" is no longer available.` }
    }
    if (!this.isAuthorized(caller, handoff)) {
      return {
        ok: false,
        text: `Access denied for session "${input.session_ref}". This reference only belongs to its original project, thread, and agent.`
      }
    }

    const includeToolOutput = input.mode !== 'outline' && input.include_tool_output === true
    if (includeToolOutput) {
      const approval = await this.approveCrossEngineToolOutput(caller, handoff)
      if (!approval.allowed)
        return { ok: false, text: approval.message ?? 'Tool output access denied.' }
    }

    const limit = Math.max(1, Math.min(input.limit ?? 12, 40))
    const startIndex = Math.max(0, (input.start_turn ?? 1) - 1)
    const options =
      input.mode === 'range'
        ? { beforeTurn: startIndex + limit, limit, includeToolOutput }
        : input.mode === 'recent'
          ? { limit, includeToolOutput }
          : { limit: 200, includeToolOutput: false }
    const page = await readHandoffTranscriptFromProviders(
      this.indexService.externalProviders,
      handoff.previousEngine,
      handoff.previousNativeSessionId,
      options
    )
    const current = loadAgentHandoffByRef(this.db, token)
    if (!current || !this.isAuthorized(caller, current)) {
      return { ok: false, text: 'Session access has been revoked.' }
    }
    if (!page) {
      return {
        ok: false,
        text: `The previous ${handoff.previousEngineName} session transcript is no longer available on disk or was not persisted. Continue from Cowoo thread history instead.`
      }
    }

    if (input.mode === 'outline') {
      return {
        ok: true,
        text: `Previous session (${handoff.previousEngineName}, ${page.totalTurns} turns; read-only):\n${formatHandoffOutline(page.turns)}`
      }
    }
    const selected =
      input.mode === 'range'
        ? page.turns.filter((turn) => turn.index >= startIndex && turn.index < startIndex + limit)
        : page.turns.slice(-limit)
    if (selected.length === 0) {
      return {
        ok: true,
        text: `No turns found in the requested range (${page.totalTurns} turns available in the previous session).`
      }
    }
    return {
      ok: true,
      text: `Previous session (${handoff.previousEngineName}, showing ${selected.length}/${page.totalTurns} turns; read-only):\n\n${formatHandoffTurns(selected, includeToolOutput)}`
    }
  }

  async executeSearch(
    caller: SessionContextCaller,
    input: { readonly session_ref: string; readonly query: string; readonly limit?: number }
  ): Promise<{ readonly ok: boolean; readonly text: string }> {
    const token = handoffRefToken(input.session_ref)
    if (!token) return { ok: false, text: `Invalid session_ref format: "${input.session_ref}".` }
    const handoff = loadAgentHandoffByRef(this.db, token)
    if (!handoff) {
      return { ok: false, text: `Session "${input.session_ref}" is no longer available.` }
    }
    if (!this.isAuthorized(caller, handoff)) {
      return {
        ok: false,
        text: `Access denied for session "${input.session_ref}". This reference only belongs to its original project, thread, and agent.`
      }
    }
    const limit = Math.max(1, Math.min(input.limit ?? 10, 25))
    const hits = await searchHandoffTranscriptFromProviders(
      this.indexService.externalProviders,
      handoff.previousEngine,
      handoff.previousNativeSessionId,
      input.query,
      limit
    )
    const current = loadAgentHandoffByRef(this.db, token)
    if (!current || !this.isAuthorized(caller, current)) {
      return { ok: false, text: 'Session access has been revoked.' }
    }
    if (hits === null) {
      return {
        ok: false,
        text: `The previous ${handoff.previousEngineName} session transcript is no longer available on disk or cannot be searched. Continue from Cowoo thread history instead.`
      }
    }
    if (hits.length === 0) {
      return {
        ok: true,
        text: `No matches for "${input.query}" in session "${input.session_ref}".`
      }
    }
    const formatted = hits
      .map((hit) => `- Turn ${hit.turnIndex + 1} (${hit.role}): ${hit.snippet}`)
      .join('\n')
    return {
      ok: true,
      text: `Found ${hits.length} match(es) for "${input.query}" in "${input.session_ref}":\n${formatted}`
    }
  }
}
