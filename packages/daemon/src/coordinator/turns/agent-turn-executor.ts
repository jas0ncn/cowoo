import { rowToMessage, withTransaction, type MessageRow } from '../../db/row-mappers.js'
import { prependSessionHistory } from '../../db/pi-history.js'
import {
  applyLiveTurnEvent,
  BuiltinEngineKindSchema,
  usageDuration,
  type DiffQuoteReference,
  type Message,
  type TransportKind,
  type UsageEvent
} from '@cowoo/shared'
import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import {
  captureWorkspaceGitSnapshot,
  recordAgentTurnAttribution,
  type WorkspaceGitSnapshot
} from '../../workspace/git-change-attribution-tracker.js'
import {
  eventToPendingInteraction,
  type PendingInteractionRegistry
} from './pending-interaction-registry.js'
import { updateMessageRow } from '../../chat/messages/thread-message-store.js'
import { saveAgentSessionHandle } from './agent-session-store.js'
import {
  buildThreadTurnInput,
  enrichTurnInputWithSessionContext,
  type ThreadTurnRequest
} from './thread-turn-input.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ActiveTurnRecord } from './active-agent-turns.js'

export async function runStreamingAgentTurn(context: {
  readonly deps: ThreadTurnRunnerDeps
  readonly adapters: Record<TransportKind, AgentEngineAdapter>
  readonly activeTurns: Map<string, ActiveTurnRecord>
  readonly interactionRegistry: PendingInteractionRegistry
  readonly params: ThreadTurnRequest
  readonly onRunning: (threadId: string) => void
  readonly onFinished: (
    threadId: string,
    agentId: string,
    status: Message['status'],
    steered: boolean
  ) => void
}): Promise<void> {
  const { deps, adapters, activeTurns, interactionRegistry, params, onRunning, onFinished } =
    context
  const { thread, agent } = params
  let message: Message = { ...params.agentMessage, steps: [...params.agentMessage.steps] }
  const abortController = new AbortController()
  let checkpoint: { sid: string; tid: string } | undefined
  let record: ActiveTurnRecord | undefined
  let workspaceSnapshot: WorkspaceGitSnapshot | null = null
  const startedAt = performance.now()
  const turnKey = `${thread.id}:${agent.id}:${message.id}`
  let failureKind: Extract<UsageEvent, { name: 'agent_turn_finished' }>['failure_kind'] =
    'turn_setup_failed'
  let releaseEngine: (() => void) | undefined

  deps.log?.({ event: 'turn_started', turnKey, source: 'thread', transport: agent.transport })

  try {
    record = {
      threadId: thread.id,
      agentId: agent.id,
      agentName: agent.name,
      triggerMessageId: params.triggerMessageId,
      transport: agent.transport,
      engineStarted: false,
      controller: abortController,
      snapshot: message,
      steered: false
    }
    // Register activeTurns synchronously before any await so immediate abort/queue calls observe it.
    activeTurns.set(message.id, record)
    onRunning(thread.id)
    releaseEngine = deps.acquireEngineUse?.(agent.engine)
    const baseInput = await buildThreadTurnInput(deps, params, abortController.signal)
    abortController.signal.throwIfAborted()

    if (agent.engine === 'pi' && !baseInput.resumeHandle) {
      const legacy = deps.db
        .prepare(
          'SELECT 1 FROM legacy_pi_sessions WHERE thread_id = ? AND agent_id = ? AND consent_at IS NULL'
        )
        .get(thread.id, agent.id)
      if (legacy) {
        const decision = await interactionRegistry.requestLocalApproval(
          {
            threadId: thread.id,
            messageId: message.id,
            agentId: agent.id,
            title: 'Start a new Pi session',
            action: 'start_pi_rpc_session',
            detail:
              "Start an independent Pi session with recent messages from this agent's conversation. Cowoo keeps the original ACP session reference.",
            options: [
              { id: 'allow_once', label: 'Start new session', kind: 'allow_once' },
              { id: 'deny', label: 'Cancel', kind: 'deny' }
            ],
            signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(120_000)])
          },
          (interaction) => deps.broadcast({ kind: 'interaction_requested', interaction })
        )

        abortController.signal.throwIfAborted()
        if (decision !== 'allow_once')
          throw new Error('A new Pi session requires your confirmation.')
        deps.db
          .prepare(
            'UPDATE legacy_pi_sessions SET consent_at = ? WHERE thread_id = ? AND agent_id = ?'
          )
          .run(Date.now(), thread.id, agent.id)
      }
    }

    const enrichedInput = deps.sessionContextService
      ? await enrichTurnInputWithSessionContext(deps, thread.id, params.prompt, baseInput)
      : baseInput
    const turnInput = !enrichedInput.resumeHandle
      ? {
          ...enrichedInput,
          prompt: prependSessionHistory(deps.db, thread.id, agent.id, enrichedInput.prompt)
        }
      : enrichedInput

    if (abortController.signal.aborted) {
      message.status = 'aborted'
      message.completedAt = Date.now()
      return
    }

    let sessionId = turnInput.resumeHandle?.nativeSessionId
    try {
      workspaceSnapshot = await captureWorkspaceGitSnapshot(params.project, thread)
    } catch {
      workspaceSnapshot = null
    }
    abortController.signal.throwIfAborted()
    const adapter = adapters[agent.transport]
    failureKind = 'engine_error'
    if (turnInput.model) {
      message.turnModel = turnInput.model
      deps.db
        .prepare('UPDATE messages SET turn_model = ? WHERE id = ?')
        .run(turnInput.model, message.id)
    }
    record.input = turnInput
    record.engineStarted = true
    for await (const rawEvent of adapter.runTurn(turnInput)) {
      // The retry UI resumes a saved handle. A failed historical fork has no branch handle yet.
      const event =
        turnInput.forkAt && rawEvent.type === 'error' && rawEvent.resumeFailure
          ? { type: 'error' as const, message: rawEvent.message, recoverable: false }
          : rawEvent
      if (abortController.signal.aborted && event.type === 'error') break
      if (event.type === 'error' && event.resumeFailure) failureKind = 'resume_failed'
      deps.broadcast({
        kind: 'agent_event',
        threadId: thread.id,
        messageId: message.id,
        agentId: agent.id,
        event
      })
      if (event.type === 'turn_model')
        deps.db
          .prepare('UPDATE messages SET turn_model = ? WHERE id = ?')
          .run(event.model, message.id)
      if (event.type === 'session_title') {
        const updated = deps.repository.applyThreadTitle(thread.id, event.title, agent.id)
        if (updated) deps.broadcast({ kind: 'thread_updated', thread: updated })
        continue
      }
      if (event.type === 'session_init') {
        sessionId = event.nativeSessionId
        saveAgentSessionHandle(deps.db, thread.id, agent, event.nativeSessionId)
        deps.onNativeSessionRecorded?.(event.nativeSessionId)
      }
      if (event.type === 'turn_complete' && event.nativeTurnId && sessionId)
        checkpoint = { sid: sessionId, tid: event.nativeTurnId }
      const pendingInteraction = eventToPendingInteraction(event, {
        threadId: thread.id,
        messageId: message.id,
        agentId: agent.id
      })
      if (pendingInteraction) {
        interactionRegistry.register(pendingInteraction, agent.transport)
        deps.broadcast({ kind: 'interaction_requested', interaction: pendingInteraction })
      }
      if (event.type === 'error' && event.resumeFailure && turnInput.resumeHandle) {
        const {
          prompt,
          images,
          fileAttachments,
          reasoning,
          otherMentionedAgents,
          appendThreadTitlePrompt,
          diffReferences
        } = params
        deps.db.prepare('UPDATE messages SET resume_retry_json = ? WHERE id = ?').run(
          JSON.stringify({
            reason: event.resumeFailure,
            canFork: event.canFork ?? agent.engine === 'codex',
            engine: agent.engine,
            sessionId,
            prompt,
            images,
            fileAttachments,
            diffReferences,
            reasoning,
            otherMentionedAgents,
            triggerMessageId: params.triggerMessageId,
            appendThreadTitlePrompt
          }),
          message.id
        )
      }
      message = applyLiveTurnEvent(message, event)
      record.snapshot = message
    }
    if (abortController.signal.aborted) {
      message.status = 'aborted'
      message.completedAt = Date.now()
    } else if (message.status === 'streaming') {
      message.status = 'done'
      message.completedAt = Date.now()
    }
  } catch (error) {
    message.status = abortController.signal.aborted ? 'aborted' : 'error'
    if (!abortController.signal.aborted) {
      message.content = error instanceof Error ? error.message : String(error)
    }
    message.completedAt = Date.now()
  } finally {
    if (record?.steering) await record.steering.done
    abortController.abort()
    releaseEngine?.()
    message.steps = []
    const firstPublication = deps.db
      .prepare('SELECT min(created_at) AS time FROM messages WHERE turn_id = ? AND thread_id = ?')
      .get(message.id, message.threadId) as { time: number | null }
    const firstReplyTime =
      firstPublication.time === null
        ? undefined
        : usageDuration(firstPublication.time - message.createdAt)
    if (workspaceSnapshot) {
      try {
        await recordAgentTurnAttribution(deps.db, workspaceSnapshot, {
          project: params.project,
          thread,
          agentId: agent.id,
          messageId: message.id
        })
      } catch {
        // Attribution tracking is best-effort and must never fail turn completion.
      }
    }
    activeTurns.delete(message.id)
    for (const stale of interactionRegistry.clearForMessage(message.id)) {
      deps.broadcast({
        kind: 'interaction_resolved',
        threadId: stale.threadId,
        requestId: stale.requestId
      })
    }
    const publications = withTransaction(deps.db, () => {
      if (checkpoint && message.status === 'done') {
        message.nativeTurnId = checkpoint.tid
        deps.db
          .prepare(`UPDATE messages SET native_turn_id = ?, checkpoint_sid = ?, checkpoint_engine = ?
          WHERE thread_id = ? AND (id = ? OR turn_id = ?)`)
          .run(checkpoint.tid, checkpoint.sid, agent.engine, thread.id, message.id, message.id)
      }
      updateMessageRow(deps.db, message)
      return deps.db
        .prepare(`UPDATE messages SET turn_pending = 0, turn_model = ?
      WHERE turn_id = ? AND turn_pending = 1 RETURNING *`)
        .all(message.turnModel ?? null, message.id) as unknown as MessageRow[]
    })
    deps.log?.({
      event: 'turn_finished',
      turnKey,
      status: message.status,
      elapsedMs: Math.round(performance.now() - startedAt),
      ...(message.status === 'error' && { failureKind })
    })
    deps.broadcast({ kind: 'message_updated', message })
    for (const publication of publications) {
      deps.broadcast({ kind: 'message_updated', message: rowToMessage(publication) })
    }
    if (deps.distillationCoordinator) {
      const triggerRow = params.triggerMessageId
        ? (deps.db
            .prepare(
              'SELECT sender_type, content, diff_refs_json, created_at FROM messages WHERE id = ?'
            )
            .get(params.triggerMessageId) as
            | {
                sender_type: string
                content: string
                diff_refs_json: string | null
                created_at: number
              }
            | undefined)
        : undefined
      const isUserTrigger = triggerRow?.sender_type === 'user'
      let parsedDiffRefs: readonly DiffQuoteReference[] | undefined = params.diffReferences
      if ((!parsedDiffRefs || parsedDiffRefs.length === 0) && triggerRow?.diff_refs_json) {
        try {
          const parsed = JSON.parse(triggerRow.diff_refs_json)
          if (Array.isArray(parsed)) parsedDiffRefs = parsed as DiffQuoteReference[]
        } catch {
          parsedDiffRefs = undefined
        }
      }
      const hasPriorAgentTurn = isUserTrigger
        ? Boolean(
            deps.db
              .prepare(
                "SELECT 1 FROM messages WHERE thread_id = ? AND sender_type = 'agent' AND status = 'done' AND created_at <= ? AND id != ? LIMIT 1"
              )
              .get(thread.id, triggerRow.created_at, message.id)
          )
        : false
      deps.distillationCoordinator.recordTurnSignals({
        threadId: thread.id,
        agentId: agent.id,
        status: message.status,
        diffRefs: isUserTrigger || !params.triggerMessageId ? parsedDiffRefs : undefined,
        userMessageText: isUserTrigger ? triggerRow.content : undefined,
        hasPriorAgentTurn
      })
    }
    const engine = BuiltinEngineKindSchema.safeParse(agent.engine)
    deps.broadcast({
      kind: 'usage_event',
      event: {
        name: 'agent_turn_finished',
        engine: engine.success ? engine.data : 'custom',
        outcome:
          message.status === 'error'
            ? 'failure'
            : message.status === 'aborted'
              ? 'cancelled'
              : 'success',
        ...(firstReplyTime && { first_reply_time: firstReplyTime }),
        ...(message.status === 'error' && { failure_kind: failureKind })
      }
    })
    onFinished(thread.id, agent.id, message.status, record?.steered ?? false)
  }
}
