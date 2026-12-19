import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  type Agent,
  type WooReport,
  type WooSession,
  type DaemonWsEvent,
  type MessageOrigin,
  type SendWooMessageInput
} from '@cowoo/shared'
import {
  isWooInternalResponse,
  readWooSession,
  recordWooOwnerRequest,
  storeWooPatrolUpdate,
  storeWooReportUpdate
} from './woo-owner-messages.js'
import { registerWooReportSource, revokeWooReportSource } from './woo-report-sources.js'
import { getWooWorkReplacement, getWooWorkReportRequest } from './woo-work-goals.js'
import { getWooTurnContext, prepareWooTurn } from './woo-turn-input.js'
import { PrivateInquiryStore } from './private-inquiry-store.js'
import { rowToMessage, withTransaction, type MessageRow } from '../db/row-mappers.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'

export type WooRuntimeSettings = Pick<Agent, 'model' | 'permissionMode' | 'reasoning'> & {
  readonly engine: Agent['engine'] | null
}

interface WooTurnRow {
  id: string
  request_message_id: string
  source_thread_id: string | null
  source_message_id: string | null
  reasoning_json: string | null
}

class WooTurnClaimLost extends Error {}

export interface InternalWooRunResult {
  readonly messageId: string
  readonly status: string
  readonly text: string
}

export class WooSessionService {
  private readonly internalRuns = new Map<
    string,
    { resolve: (result: InternalWooRunResult) => void; notificationId: string }
  >()

  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    private readonly runner: ThreadTurnRunner,
    private readonly broadcast: (event: DaemonWsEvent) => void,
    private readonly getSettings: () => WooRuntimeSettings
  ) {}

  get(): WooSession {
    return readWooSession(this.db)
  }

  send(input: SendWooMessageInput, origin?: MessageOrigin, replyToMessageId?: string) {
    const message = recordWooOwnerRequest(
      this.db,
      this.paths,
      () => Boolean(this.getSettings().engine),
      input,
      origin,
      replyToMessageId
    )
    if (!message) return null
    for (const messageId of this.internalRuns.keys())
      this.runner.abortTurn(WOO_THREAD_ID, messageId)
    this.broadcast({ kind: 'message_created', message })
    this.drain()
    return message
  }

  abort(): boolean {
    const cleared = this.db
      .prepare(`UPDATE woo_turns SET state = 'finished'
      WHERE state = 'queued' AND source_message_id IS NULL`)
      .run()
    const aborted = this.runner.abortThread(WOO_THREAD_ID)
    return aborted || Boolean(cleared.changes)
  }

  registerReportSource(requestMessageId: string, threadId: string, agentId: string): boolean {
    return registerWooReportSource(this.db, requestMessageId, threadId, agentId)
  }

  enqueueReport(report: WooReport, callerAgentId: string): boolean {
    const dispatchRequest = getWooWorkReportRequest(this.db, report.sourceMessageId)
    if (dispatchRequest && dispatchRequest !== report.requestMessageId) return false
    if (getWooWorkReplacement(this.db, report.requestMessageId)) return false
    const created = this.db
      .prepare(`INSERT OR IGNORE INTO woo_turns
      (id, request_message_id, source_thread_id, source_message_id)
      SELECT ?, permission.request_message_id, permission.source_thread_id, source.id
      FROM woo_report_sources permission
      JOIN messages source ON source.thread_id = permission.source_thread_id
      JOIN threads thread ON thread.id = permission.source_thread_id
      JOIN projects project ON project.id = thread.project_id
      JOIN agents author ON author.id = source.sender_agent_id
      WHERE permission.request_message_id = ? AND permission.source_thread_id = ? AND permission.agent_id = ?
      AND source.id = ? AND source.sender_type = 'agent' AND source.sender_agent_id = permission.agent_id
      AND source.status = 'done' AND source.content <> ''
      AND thread.hidden = 0 AND thread.archived_at IS NULL
      AND project.archived_at IS NULL AND author.archived_at IS NULL
      AND (author.project_id = project.id OR EXISTS (
        SELECT 1 FROM project_global_agents membership
        WHERE membership.project_id = project.id AND membership.agent_id = author.id
      ))
    `)
      .run(
        report.id,
        report.requestMessageId,
        report.sourceThreadId,
        callerAgentId,
        report.sourceMessageId
      )
    if (created.changes) this.drain()
    return Boolean(created.changes)
  }

  /**
   * Queues a private-inquiry answer as an internal Woo event. Valid only while its
   * coordination is active and the request is a real owner message; never a user message.
   */
  enqueuePrivateReply(threadId: string, replyMessageId: string, requestMessageId: string): boolean {
    if (getWooWorkReplacement(this.db, requestMessageId)) return false
    if (!new PrivateInquiryStore(this.db).deliverableReply(threadId, replyMessageId)) return false
    const created = this.db
      .prepare(`INSERT OR IGNORE INTO woo_turns
        (id, request_message_id, source_thread_id, source_message_id)
        SELECT ?, request.id, ?, ? FROM messages request
        WHERE request.id = ? AND request.thread_id = ? AND request.sender_type = 'user'`)
      .run(randomUUID(), threadId, replyMessageId, requestMessageId, WOO_THREAD_ID)
    if (created.changes) this.drain()
    // Already queued (restart between queueing and recording delivery) counts as delivered.
    return Boolean(created.changes) || this.hasQueuedReport(threadId, replyMessageId)
  }

  private hasQueuedReport(threadId: string, messageId: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM woo_turns WHERE source_thread_id = ? AND source_message_id = ?')
        .get(threadId, messageId)
    )
  }

  revokeReportSource(requestMessageId: string, threadId: string, agentId: string): void {
    revokeWooReportSource(this.db, requestMessageId, threadId, agentId)
  }

  /**
   * Runs one internal Woo turn (scheduled patrol). The input is never stored as a user message
   * and has no origin, so nothing inherits an external delivery target. Resolves only when the
   * turn has actually finished; the caller decides success from the final status.
   * Rejects when the owner's conversation is busy so patrols never displace it.
   */
  runInternal(
    prompt: string,
    onStarted: (messageId: string) => void,
    notificationId: string
  ): Promise<InternalWooRunResult> {
    const settings = this.getSettings()
    if (!settings.engine) return Promise.reject(new Error('Select an engine in Woo settings.'))
    if (
      this.runner.hasActiveTurnsInThread(WOO_THREAD_ID) ||
      this.db.prepare("SELECT 1 FROM woo_turns WHERE state IN ('queued', 'running')").get()
    ) {
      return Promise.reject(new Error('Woo is busy with the owner; the patrol will retry.'))
    }
    const { thread, project, agent } = getWooTurnContext(this.db, {
      ...settings,
      engine: settings.engine
    })
    return new Promise((resolve, reject) => {
      try {
        const message = this.runner.startStreamingAgentMessage({
          project,
          thread,
          agent,
          teammates: [agent],
          prompt,
          wooInternalReport: true,
          createdAt: Date.now()
        })
        this.internalRuns.set(message.id, { resolve, notificationId })
        onStarted(message.id)
      } catch (error) {
        reject(error)
      }
    })
  }

  /** Daemon shutdown: waiters would never be notified, so fail them. */
  dispose(): void {
    for (const [messageId, run] of this.internalRuns) {
      run.resolve({ messageId, status: 'aborted', text: '' })
    }
    this.internalRuns.clear()
  }

  private get inquiries() {
    return new PrivateInquiryStore(this.db)
  }

  private privateReport(threadId: string, messageId: string) {
    const reply = this.inquiries.deliverableReply(threadId, messageId)
    return reply
      ? {
          id: messageId,
          thread_id: threadId,
          content: reply.content,
          privateInquiry: true,
          coordinationId: reply.coordinationId,
          projectId: reply.projectId,
          recipientAgentId: reply.recipientAgentId
        }
      : null
  }

  private publishInternalUpdate(responseMessageId: string, content: string): string {
    const id = this.internalRuns.get(responseMessageId)!.notificationId
    if (
      this.db
        .prepare('SELECT 1 FROM messages WHERE id = ? AND thread_id = ?')
        .get(id, WOO_THREAD_ID)
    )
      return id
    const message = storeWooPatrolUpdate(this.db, content, id)
    this.broadcast({ kind: 'message_created', message })
    this.broadcast({ kind: 'message_updated', message })
    return message.id
  }

  publishReportUpdate(responseMessageId: string, content: string): string {
    const internal = this.internalRuns.get(responseMessageId)
    if (internal) {
      if (!this.runner.canUseTurnConversation(WOO_THREAD_ID, WOO_AGENT_ID, responseMessageId)) {
        throw new Error('This patrol is no longer active.')
      }
      return this.publishInternalUpdate(responseMessageId, content)
    }
    const update = storeWooReportUpdate(this.db, responseMessageId, content)
    if (update.message) {
      this.broadcast({ kind: 'message_created', message: update.message })
      this.broadcast({ kind: 'message_updated', message: update.message })
    }
    return update.id
  }

  isInternalResponse(messageId: string): boolean {
    return isWooInternalResponse(this.db, messageId)
  }

  recover(): void {
    // In-flight actions may already have taken effect. Resume only work that had not started.
    this.db
      .prepare(`UPDATE woo_turns SET state = 'finished' WHERE state = 'running'
      AND EXISTS (SELECT 1 FROM messages WHERE id = response_message_id AND status != 'streaming')`)
      .run()
    this.drain()
  }

  turnFinished(messageId: string): void {
    const internal = this.internalRuns.get(messageId)
    if (internal) {
      this.internalRuns.delete(messageId)
      const row = this.db
        .prepare('SELECT status, content FROM messages WHERE id = ?')
        .get(messageId) as { status: string; content: string } | undefined
      internal.resolve({ messageId, status: row?.status ?? 'missing', text: row?.content ?? '' })
      this.drain()
      return
    }
    const failure = this.db
      .prepare(`SELECT 1 FROM messages
      WHERE id = ? AND status = 'error' AND json_extract(resume_retry_json, '$.reason') = 'failed'`)
      .get(messageId)
    if (failure) {
      const retry = withTransaction(this.db, () => {
        const result = this.db
          .prepare(`UPDATE woo_turns SET state = 'queued', retried_resume = 1
          WHERE response_message_id = ? AND state = 'running' AND retried_resume = 0`)
          .run(messageId)
        if (!result.changes) return false
        this.db
          .prepare('DELETE FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?')
          .run(WOO_THREAD_ID, WOO_AGENT_ID)
        return true
      })
      if (retry) {
        this.drain()
        return
      }
    }
    this.db
      .prepare("UPDATE woo_turns SET state = 'finished' WHERE response_message_id = ?")
      .run(messageId)
    this.drain()
  }

  drain(): void {
    if (this.runner.hasActiveTurnsInThread(WOO_THREAD_ID)) return
    if (this.db.prepare("SELECT 1 FROM woo_turns WHERE state = 'running'").get()) return
    const settings = this.getSettings()
    if (!settings.engine) return
    const { thread, project, agent } = getWooTurnContext(this.db, {
      ...settings,
      engine: settings.engine
    })
    const next = this.db.prepare(`SELECT * FROM woo_turns WHERE state = 'queued'
      ORDER BY source_message_id IS NOT NULL, rowid LIMIT 1`)
    for (
      let turn = next.get() as WooTurnRow | undefined;
      turn;
      turn = next.get() as WooTurnRow | undefined
    ) {
      if (turn.source_message_id && getWooWorkReplacement(this.db, turn.request_message_id)) {
        this.db.prepare("UPDATE woo_turns SET state = 'finished' WHERE id = ?").run(turn.id)
        continue
      }
      const request = rowToMessage(
        (this.db.prepare('SELECT * FROM messages WHERE id = ?').get(turn.request_message_id) as
          | MessageRow
          | undefined)!
      )
      const privateReply =
        turn.source_message_id && turn.source_thread_id
          ? this.privateReport(turn.source_thread_id, turn.source_message_id)
          : null
      const report = privateReply
        ? privateReply
        : turn.source_message_id && !this.inquiries.isPrivateThread(turn.source_thread_id ?? '')
          ? this.db
              .prepare(`SELECT source.content, source.id, thread.id AS thread_id
          FROM woo_report_sources permission
          JOIN threads thread ON thread.id = permission.source_thread_id
          JOIN projects project ON project.id = thread.project_id
          JOIN messages source ON source.thread_id = thread.id AND source.sender_agent_id = permission.agent_id
          JOIN agents author ON author.id = permission.agent_id
          WHERE permission.request_message_id = ? AND thread.id = ? AND source.id = ?
          AND project.archived_at IS NULL AND thread.archived_at IS NULL AND thread.hidden = 0
          AND author.archived_at IS NULL
          AND (author.project_id = project.id OR EXISTS (
            SELECT 1 FROM project_global_agents membership
            WHERE membership.project_id = project.id AND membership.agent_id = author.id
          ))`)
              .get(request.id, turn.source_thread_id, turn.source_message_id)
          : undefined
      if (turn.source_message_id && !report) {
        this.db.prepare("UPDATE woo_turns SET state = 'finished' WHERE id = ?").run(turn.id)
        continue
      }
      const input = prepareWooTurn(
        this.paths,
        { project, thread, agent },
        request,
        report,
        turn.reasoning_json
      )
      const turnId = turn.id
      try {
        this.runner.startStreamingAgentMessage(input, (messageId) => {
          const claim = this.db
            .prepare(`UPDATE woo_turns
            SET state = 'running', response_message_id = ?
            WHERE id = ? AND state = 'queued'
            AND NOT EXISTS (SELECT 1 FROM woo_turns WHERE state = 'running')`)
            .run(messageId, turnId)
          if (!claim.changes) throw new WooTurnClaimLost()
        })
      } catch (error) {
        if (!(error instanceof WooTurnClaimLost)) throw error
      }
      return
    }
  }
}
