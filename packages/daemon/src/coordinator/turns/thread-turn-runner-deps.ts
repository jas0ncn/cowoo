import type { ThreadArtifactService } from '../../workspace/artifacts/thread-artifact-service.js'
import {
  createEngineAdapters,
  mapClaudeRateLimitEvent,
  recordCodexLiveRateLimits,
  recordTraeLiveRateLimits,
  type EngineNodeExecutableResolver
} from '@cowoo/agent-engine'
import type { TurnMcpCredentials } from '../../mcp/turn-mcp-credentials.js'
import type {
  AgentPermissionMode,
  DaemonWsEvent,
  EngineKind,
  Message,
  PendingConnectorAuthInteraction
} from '@cowoo/shared'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { DatabaseSync } from 'node:sqlite'
import { compactHistoricalTurnSteps } from '../../db/migrate-thread-conversation.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import type {
  LocalConnectorAuthRequest,
  PendingInteractionRegistry
} from './pending-interaction-registry.js'
import type { AgentGrowthStore } from '../../agents/agent-growth-store.js'
import type { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import type { AgentSkillStore } from '../../agents/agent-skill-store.js'
import type { DistillationCoordinator } from '../../agents/distillation-coordinator.js'
import type { ProjectDomainMapStore } from '../../agents/project-domain-map-store.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import type { SessionContextService } from '../../chat/session-history/session-context-loader.js'
import type { BrowserStore } from '../../settings/browser-store.js'
import type { EngineQuotaService } from '../../engine-quota/engine-quota-service.js'
import type { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import type { MemoryContextMetrics } from '../../memory/memory-context-builder.js'
import type { MemoryReaderStore } from '../../memory/memory-reader.js'
import type { MemorySessionStateStore } from '../../memory/memory-session-policy.js'

export interface ThreadTurnRunnerDeps {
  readonly artifactService?: ThreadArtifactService
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly memoryStore: AgentMemoryStore
  readonly memoryReader?: MemoryReaderStore
  readonly memorySessionState?: MemorySessionStateStore
  readonly memoryClock?: () => number
  readonly onMemoryRecall?: (metrics: MemoryContextMetrics) => void
  readonly domainMapStore?: ProjectDomainMapStore
  readonly skillStore?: AgentSkillStore
  readonly growthStore?: AgentGrowthStore
  readonly distillationCoordinator?: DistillationCoordinator
  readonly engineSettingsStore?: EngineSettingsStore
  readonly acquireEngineUse?: (engine: EngineKind) => () => void
  readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  readonly engineQuotaService?: EngineQuotaService
  readonly browserStore?: BrowserStore
  readonly sessionContextService?: SessionContextService
  readonly onWooTurnFinished?: (messageId: string) => void
  readonly authorizeTelegramTurn?: (request: ThreadTurnRequest) => AgentPermissionMode
  /** Private inquiry sessions run read-only: approvals are denied, nothing is distilled. */
  readonly isPrivateInquiryThread?: (threadId: string) => boolean
  readonly onTurnFinished?: (threadId: string, messageId: string, status: Message['status']) => void
  readonly onNativeSessionRecorded?: (nativeSessionId: string) => void
  readonly getDaemonUrl: () => string
  readonly daemonToken: string
  readonly daemonInstanceId?: string
  readonly turnMcpCredentials?: TurnMcpCredentials
  readonly log?: DaemonLogWriter
  readonly broadcast: (event: DaemonWsEvent) => void
}

export function createThreadEngineAdapters(deps: ThreadTurnRunnerDeps) {
  const quota = deps.engineQuotaService

  return createEngineAdapters({
    log: deps.log,
    resolveNodeExecutable: deps.resolveNodeExecutable,
    ...(quota && {
      onClaudeRateLimits: (payload) => {
        const patch = mapClaudeRateLimitEvent(payload)
        if (patch) quota.recordLiveQuota('claude', patch)
      },
      onCodexRateLimits: (payload) =>
        recordCodexLiveRateLimits(payload, (engine, patch) => quota.recordLiveQuota(engine, patch)),
      onTraeRateLimits: (payload) =>
        recordTraeLiveRateLimits(payload, (engine, patch) => quota.recordLiveQuota(engine, patch))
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
