import {
  createEngineAdapters,
  mapClaudeRateLimitEvent,
  recordCodexLiveRateLimits
} from '@cowoo/agent-engine'
import type { TurnMcpCredentials } from '../../mcp/turn-mcp-credentials.js'
import type { DaemonWsEvent } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../../db/project-repository.js'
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
