import { migrateArtifactStudio } from './migrate-artifact-studio.js'
import { migrateMemory } from './migrate-memory.js'
import { migrateWooPlans } from './migrate-woo-plans.js'
import { migrateWooNames } from './migrate-woo-names.js'
import { migrateWooPreferences } from './migrate-woo-preferences.js'
import {
  migrateWorkHabits,
  migrateUserProfile,
  migrateUserProfileHistory
} from './migrate-user-profile.js'
import { migrateThreadArtifacts } from './migrate-thread-artifacts.js'
import { migrateThreadDiscussions } from './migrate-thread-discussions.js'
import { migrateWeixinConnector } from './migrate-weixin-connector.js'
import { migrateTelegramConnector } from './migrate-telegram-connector.js'
import { migrateTelegramBindingPositions } from './migrate-telegram-binding-positions.js'
import { migrateTelegramBindingPrompts } from './migrate-telegram-binding-prompts.js'

import { migrateWooWork } from './migrate-woo-work.js'
import { migrateWooSession } from './migrate-woo-session.js'
import { migratePrivateInquiries } from './migrate-private-inquiries.js'
import { withTransaction } from './row-mappers.js'
import { migrateAgentGrowth } from './migrate-agent-growth.js'
import { migrateAutomationRunContext } from './migrate-automation-run-context.js'
import { migrateBranchSessions } from './migrate-branch-sessions.js'
import { migrateConnectorNativeGroups } from './migrate-connector-native-groups.js'
import { migrateConnectors } from './migrate-connectors.js'
import { migrateThreadAgentOverrides } from './migrate-thread-agent-overrides.js'
import { migrateThreadConversation } from './migrate-thread-conversation.js'
import type { DatabaseSync } from 'node:sqlite'
import { migrateLocalThreadWorkspace } from './local-thread-workspace-migration.js'
import { migrateAssigneeRouting } from './migrate-assignee-routing.js'
import { migrateDirectThreadCompletionsIndex } from './migrate-direct-thread-completions-index.js'
import { migrateHandoffPendingIndex } from './migrate-handoff-pending-index.js'
import { migrateProjectAgentOrder } from './migrate-project-agent-order.js'
import { migrateThreadArchive } from './migrate-thread-archive.js'
import { migrateThreadUserActivity } from './migrate-thread-user-activity.js'
import { migrateAgentSwitchHandoffs } from './migrate-agent-switch-handoffs.js'
import { migratePiHistory } from './pi-history.js'
import { migratePiRpc } from './pi-rpc-migration.js'

function migrateMessageQuotes(db: DatabaseSync): void {
  withTransaction(db, () => {
    // Native-group preview builds recorded v40 before message quotes reserved that version.
    if (
      !db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'quote_json'").get()
    ) {
      db.exec('ALTER TABLE messages ADD COLUMN quote_json TEXT')
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      40,
      Date.now()
    )
  })
}

export const LATEST_SCHEMA_VERSION = 72

export function runPostCoreMigrations(db: DatabaseSync): void {
  migratePiRpc(db)
  migratePiHistory(db)
  migrateAssigneeRouting(db)
  migrateThreadUserActivity(db)
  migrateLocalThreadWorkspace(db)
  migrateDirectThreadCompletionsIndex(db)
  migrateProjectAgentOrder(db)
  migrateThreadConversation(db)
  migrateThreadArchive(db)
  migrateBranchSessions(db)
  migrateThreadAgentOverrides(db)
  migrateHandoffPendingIndex(db)
  migrateConnectors(db)
  migrateAutomationRunContext(db)
  migrateAgentGrowth(db)
  migrateMessageQuotes(db)
  migrateConnectorNativeGroups(db)
  // Preview builds used 44–46, then 51–53. Mainline reserves 51–52 for handoffs and Weixin.
  withTransaction(db, () => {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name IN (?,?)")
    const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE version=?')
    if (!exists.get('chief_turns', 'woo_turns') || applied.get(60)) return
    if (!applied.get(51)) {
      db.exec(
        'UPDATE schema_migrations SET version = CASE version WHEN 44 THEN 60 WHEN 45 THEN 61 ELSE 53 END WHERE version BETWEEN 44 AND 46'
      )
      return
    }
    db.exec('UPDATE schema_migrations SET version=60 WHERE version=51')
    if (exists.get('chief_work_operations', 'woo_work_operations')) {
      db.exec('UPDATE schema_migrations SET version=61 WHERE version=52')
    }
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 42').get()) return
    db.exec('ALTER TABLE messages ADD COLUMN reply_to_message_id TEXT')
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (42, ?)').run(Date.now())
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 43').get()) return
    db.exec('ALTER TABLE messages ADD COLUMN steer_status TEXT')
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (43, ?)').run(Date.now())
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 44').get()) return
    db.exec(`
      ALTER TABLE messages ADD COLUMN streaming_owner_id TEXT;
      ALTER TABLE messages ADD COLUMN streaming_owner_pid INTEGER;
      CREATE INDEX idx_messages_streaming ON messages(thread_id) WHERE status = 'streaming';
    `)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (44, ?)').run(Date.now())
  })
  migrateThreadArtifacts(db)
  migrateThreadDiscussions(db)
  withTransaction(db, () => {
    if (
      !db
        .prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'screen_context_json'")
        .get()
    ) {
      db.exec('ALTER TABLE messages ADD COLUMN screen_context_json TEXT')
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (48, ?)').run(
      Date.now()
    )
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 50').get()) return
    db.exec(`CREATE INDEX idx_messages_visible_transcript ON messages(thread_id, created_at)
      WHERE turn_anchor = 0 AND status = 'done' AND sender_type IN ('user', 'agent')`)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (50, ?)').run(Date.now())
  })
  migrateAgentSwitchHandoffs(db)
  migrateWeixinConnector(db)

  migrateWooSession(db)
  migrateWooWork(db)
  migratePrivateInquiries(db)
  migrateWooPreferences(db)
  migrateWooNames(db)
  migrateWooPlans(db)
  migrateMemory(db)
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=58').get()) return
    db.exec(`ALTER TABLE woo_preferences ADD COLUMN is_woo_look_back INTEGER CHECK(is_woo_look_back IN (0,1));
      CREATE TABLE woo_look_back_sources (
        memory_id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL
      );`)
    db.prepare('INSERT INTO schema_migrations VALUES (58, ?)').run(Date.now())
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=59').get()) return
    db.exec(`ALTER TABLE woo_preferences ADD COLUMN look_back_state TEXT NOT NULL DEFAULT 'idle';
 UPDATE woo_preferences SET look_back_state='completed' WHERE is_woo_look_back=1;`)
    db.prepare('INSERT INTO schema_migrations VALUES (59, ?)').run(Date.now())
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=62').get()) return
    db.exec(
      'CREATE TABLE woo_attention(id INTEGER PRIMARY KEY CHECK(id=1), alerted_at INTEGER NOT NULL)'
    )
    db.prepare('INSERT INTO schema_migrations VALUES (62, ?)').run(Date.now())
  })
  migrateUserProfile(db)
  migrateUserProfileHistory(db)
  migrateWorkHabits(db)
  renumberTelegramPreview(db)
  migrateArtifactStudio(db)
  migrateTelegramConnector(db)
  migrateTelegramBindingPositions(db)
  migrateTelegramBindingPrompts(db)
}

// Telegram previews used 66–71 before Artifact Studio shipped as 66 on main.
function renumberTelegramPreview(db: DatabaseSync): void {
  withTransaction(db, () => {
    const preview = db.prepare(`SELECT 1 FROM schema_migrations WHERE version = 66
      AND EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'telegram_settings')
      AND NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'thread_artifact_revisions')`)
    if (!preview.get()) return
    const move = db.prepare('UPDATE schema_migrations SET version = ? WHERE version = ?')
    for (let version = 71; version >= 66; version--) move.run(version + 1, version)
  })
}
