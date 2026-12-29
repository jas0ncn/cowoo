import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { SessionIndexService } from '../chat/session-history/session-index-service.js'
import { SessionLiveWatcher } from '../chat/session-history/session-live-watcher.js'
import type { DaemonLogWriter } from './daemon-log.js'

export function createSessionHistoryServices(deps: {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly settingsStore: ExternalSessionSettingsStore
  readonly broadcast: (event: import('@cowoo/shared').DaemonWsEvent) => void
  readonly log?: DaemonLogWriter
}) {
  const indexService = new SessionIndexService({
    db: deps.db,
    paths: deps.paths,
    repository: deps.repository,
    settingsStore: deps.settingsStore,
    log: deps.log
  })
  return {
    indexService,
    contextService: new SessionContextService(deps.db, indexService, deps.settingsStore),
    liveWatcher: new SessionLiveWatcher(indexService, deps.broadcast, deps.log)
  }
}
