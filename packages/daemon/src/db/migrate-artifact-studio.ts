import { classifyArtifactCategory } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateArtifactStudio(db: DatabaseSync): void {
  withTransaction(db, () => {
    const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = 66').get()
    if (applied) return

    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('messages') WHERE name = 'artifact_selections_json'"
        )
        .get()
    ) {
      db.exec('ALTER TABLE messages ADD COLUMN artifact_selections_json TEXT')
    }

    db.exec(`
CREATE TABLE IF NOT EXISTS thread_artifact_revisions (
  id          TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES thread_artifacts(id) ON DELETE CASCADE,
  thread_id   TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  rev_num     INTEGER NOT NULL,
  blob_hash   TEXT,
  size_bytes  INTEGER NOT NULL DEFAULT 0,
  mime_type   TEXT NOT NULL DEFAULT 'application/octet-stream',
  author_kind TEXT NOT NULL,
  agent_id    TEXT,
  turn_id     TEXT,
  created_at  INTEGER NOT NULL,
  UNIQUE(artifact_id, rev_num)
);

CREATE INDEX IF NOT EXISTS idx_artifact_revisions_lookup
  ON thread_artifact_revisions(artifact_id, rev_num DESC);
CREATE INDEX IF NOT EXISTS idx_artifact_revisions_thread
  ON thread_artifact_revisions(thread_id, created_at ASC);
    `)

    const existingRows = db
      .prepare(
        "SELECT id, logical_path AS logicalPath, category FROM thread_artifacts WHERE category IS NULL OR category = 'data'"
      )
      .all() as { id: string; logicalPath: string; category: string | null }[]

    if (existingRows.length > 0) {
      const updateCategory = db.prepare('UPDATE thread_artifacts SET category = ? WHERE id = ?')
      for (const row of existingRows) {
        const nextCategory = classifyArtifactCategory(row.logicalPath)
        if (nextCategory !== row.category) {
          updateCategory.run(nextCategory, row.id)
        }
      }
    }

    db.exec(`
      UPDATE thread_artifact_baselines
      SET truncated = 0, truncate_reason = NULL
      WHERE truncate_reason IN ('watcher_limit', 'depth_limit')
    `)

    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (66, ?)').run(
      Date.now()
    )
  })
}
