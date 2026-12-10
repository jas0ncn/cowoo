import {
  createEngineAdapters,
  mapClaudeRateLimitEvent,
  recordCodexLiveRateLimits
} from '@cowoo/agent-engine'
import type { TurnMcpCredentials } from '../../mcp/turn-mcp-credentials.js'
import type { DaemonWsEvent, PendingConnectorAuthInteraction } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { cleanOrphanThreadAttachments } from '../../chat/messages/thread-attachment-orphans.js'
import { createUserMessage } from '../../chat/messages/thread-message-store.js'
import { publishUserMessage } from '../../chat/messages/record-user-message.js'
import { compactHistoricalTurnSteps } from '../../db/migrate-thread-conversation.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import type {
  LocalConnectorAuthRequest,
  PendingInteractionRegistry
} from './pending-interaction-registry.js'
import { prepareUserTurn } from './prepare-user-turn.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { InternalQueuedTurn, ThreadTurnQueue } from './thread-turn-queue.js'
import type { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import type { SessionContextService } from '../../chat/session-history/session-context-loader.js'
import type { BrowserStore } from '../../settings/browser-store.js'
import type { EngineQuotaService } from '../../engine-quota/engine-quota-service.js'
import type { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'

export interface ThreadTurnRunnerDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly memoryStore: AgentMemoryStore
  readonly engineSettingsStore?: EngineSettingsStore
  readonly engineQuotaService?: EngineQuotaService
  readonly browserStore?: BrowserStore
  readonly sessionContextService?: SessionContextService
  readonly onNativeSessionRecorded?: (nativeSessionId: string) => void
  readonly getDaemonUrl: () => string
  readonly daemonToken: string
  readonly turnMcpCredentials?: TurnMcpCredentials
  readonly log?: DaemonLogWriter
  readonly broadcast: (event: DaemonWsEvent) => void
}

export function createThreadEngineAdapters(deps: ThreadTurnRunnerDeps) {
  const quota = deps.engineQuotaService

  return createEngineAdapters({
    log: deps.log,
    ...(quota && {
      onClaudeRateLimits: (payload) => {
        const patch = mapClaudeRateLimitEvent(payload)
        if (patch) quota.recordLiveQuota('claude', patch)
      },
      onCodexRateLimits: (payload) =>
        recordCodexLiveRateLimits(payload, (engine, patch) => quota.recordLiveQuota(engine, patch))
    })
  })
}

export function resumePendingThreadConversations(
  db: DatabaseSync,
  isStopping: () => boolean,
  dispatchThread: (threadId: string) => void
): void {
  db.exec(`UPDATE handoff_events SET status = 'queued', dispatched_at = NULL
    WHERE status = 'dispatched'
      AND EXISTS (SELECT 1 FROM messages WHERE id = source_message_id AND turn_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM messages WHERE relay_id = handoff_events.id)`)
  const pending = db
    .prepare(
      "SELECT DISTINCT thread_id FROM handoff_events WHERE status IN ('queued', 'pending_confirm')"
    )
    .all() as { thread_id: string }[]
  for (const { thread_id } of pending) dispatchThread(thread_id)

  const compact = () => {
    if (!isStopping() && compactHistoricalTurnSteps(db)) {
      const timer = setTimeout(compact, 100)
      timer.unref()
    }
  }
  compact()
}

export function createConnectorAuthInteractionHost(
  registry: PendingInteractionRegistry,
  broadcast: (event: DaemonWsEvent) => void
) {
  return {
    register(params: LocalConnectorAuthRequest, onCancelled?: () => void) {
      return registry.registerConnectorAuth(
        params,
        (interaction) => broadcast({ kind: 'interaction_requested', interaction }),
        onCancelled
      )
    },
    update(
      requestId: string,
      patch: Partial<
        Pick<PendingConnectorAuthInteraction, 'status' | 'qrUrl' | 'expiresAt' | 'errorMessage'>
      >
    ) {
      const updated = registry.updateConnectorAuth(requestId, patch)
      if (updated) broadcast({ kind: 'interaction_requested', interaction: updated })
    },
    resolve(requestId: string) {
      const entry = registry.take(requestId)
      if (!entry) return
      registry.resolveLocal(requestId, { kind: 'connector_auth', cancelled: false })
      broadcast({ kind: 'interaction_resolved', threadId: entry.interaction.threadId, requestId })
    }
  }
}

export function cleanupRemovedQueuedTurn(
  deps: Pick<ThreadTurnRunnerDeps, 'paths' | 'db'>,
  turnQueue: ThreadTurnQueue,
  threadId: string,
  removed: InternalQueuedTurn
): void {
  if (removed.alreadyRecordedUserMessage) return
  cleanOrphanThreadAttachments(
    deps.paths,
    deps.db,
    threadId,
    removed.attachments ?? [],
    turnQueue.list(threadId)
  )
}

export function buildQueuedTurnStartRequest(
  deps: Pick<ThreadTurnRunnerDeps, 'db' | 'paths' | 'repository' | 'broadcast'>,
  item: InternalQueuedTurn
): (Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }) | null {
  const thread = deps.repository.getThreadById(item.threadId)
  if (!thread) throw new Error(`Thread not found: ${item.threadId}`)
  const project = deps.repository.getProjectById(thread.projectId)
  if (!project) throw new Error(`Project not found: ${thread.projectId}`)
  const teammates = deps.repository.listProjectAgents(project.id)
  const agent = teammates.find(({ id }) => id === item.targetAgentId)
  if (!agent) return null

  const now = Date.now()
  let triggerMessageId = item.triggerMessageId
  if (!item.alreadyRecordedUserMessage) {
    const message = createUserMessage(
      thread.id,
      agent.id,
      item.content,
      now,
      item.attachments,
      item.diffReferences,
      [],
      item.origin
    )
    publishUserMessage(deps, message)
    triggerMessageId = message.id
  }

  return prepareUserTurn(
    deps.paths,
    { project, thread, teammates, agent },
    { ...item, triggerMessageId },
    now + 1
  )
}
