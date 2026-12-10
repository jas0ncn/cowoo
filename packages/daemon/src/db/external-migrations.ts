import type { DatabaseSync } from 'node:sqlite'
import { migrateLocalThreadWorkspace } from './local-thread-workspace-migration.js'
import { migrateAssigneeRouting } from './migrate-assignee-routing.js'
import { migrateConnectors } from './migrate-connectors.js'
import { migrateThreadUserActivity } from './migrate-thread-user-activity.js'
import { migratePiHistory } from './pi-history.js'
import { migratePiRpc } from './pi-rpc-migration.js'

export function runExternalSchemaMigrations(db: DatabaseSync): void {
  migratePiRpc(db)
  migratePiHistory(db)
  migrateAssigneeRouting(db)
  migrateThreadUserActivity(db)
  migrateLocalThreadWorkspace(db)
  migrateConnectors(db)
}
