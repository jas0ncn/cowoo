import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  artifactTurnKey,
  buildArtifactTimelineTurns,
  classifyArtifactCategory,
  createEmptyCategoryCounts,
  displayWorkspacePath,
  isDeliverableCategory,
  type ArtifactAuthorKind,
  type ArtifactLineageEvent,
  type ArtifactStatus,
  type Thread,
  type ThreadArtifact,
  type ThreadArtifactsResponse
} from '@cowoo/shared'
import { withTransaction } from '../../db/row-mappers.js'
import type { ArtifactFingerprint } from './thread-artifact-baseline.js'

export interface ArtifactActor {
  kind: ArtifactAuthorKind
  agentId: string | null
  turnId: string | null
}

export interface RecordedArtifactChange {
  id: string
  path: string
  status: ArtifactStatus
  actor: ArtifactActor
}

interface Baseline {
  baselineFileCount: number
  truncateReason: ThreadArtifactsResponse['truncateReason'] | null
}

type ArtifactRow = Omit<
  ThreadArtifact,
  | 'lineage'
  | 'category'
  | 'isDeliverable'
  | 'revisionCount'
  | 'displayPath'
  | 'fileName'
  | 'extension'
  | 'directory'
> &
  ArtifactFingerprint & { category: ThreadArtifact['category'] | null; dismissed: number }

const ARTIFACT_SELECT = `
  SELECT id, thread_id AS threadId, project_id AS projectId, logical_path AS logicalPath,
    category, status, size_bytes AS sizeBytes, mtime_ms AS mtimeMs, content_hash AS contentHash, dismissed,
    created_by_kind AS createdByKind, created_by_agent_id AS createdByAgentId,
    created_at AS createdAt, created_turn_id AS createdTurnId, created_message_id AS createdMessageId,
    updated_by_kind AS updatedByKind, updated_by_agent_id AS updatedByAgentId,
    updated_at AS updatedAt, latest_turn_id AS latestTurnId, latest_message_id AS latestMessageId
  FROM thread_artifacts`

// Legacy shared-workspace scans could create direct-chat rows without an owning turn.
const directOwnership = `(? IS NULL OR EXISTS (
    SELECT 1 FROM thread_artifact_events e
    WHERE e.artifact_id = thread_artifacts.id AND e.author_kind = 'agent'
      AND e.agent_id = ? AND e.turn_id IS NOT NULL
  ))`

export class ThreadArtifactStore {
  constructor(private readonly db: DatabaseSync) {}

  canTrack(threadId: string) {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 FROM threads WHERE id = ? AND archived_at IS NULL AND status != 'archived'"
        )
        .get(threadId)
    )
  }

  getBaseline(threadId: string) {
    return this.db
      .prepare(
        'SELECT baseline_file_count AS baselineFileCount, truncate_reason AS truncateReason FROM thread_artifact_baselines WHERE thread_id = ?'
      )
      .get(threadId) as Baseline | undefined
  }

  saveBaseline(
    threadId: string,
    entries: Map<string, ArtifactFingerprint>,
    truncateReason: Baseline['truncateReason']
  ) {
    const persistedReason = truncateReason === 'file_limit' ? 'file_limit' : null
    withTransaction(this.db, () => {
      const inserted = this.db
        .prepare(`
        INSERT OR IGNORE INTO thread_artifact_baselines
          (thread_id, captured_at, baseline_file_count, truncated, truncate_reason)
        SELECT id, ?, ?, ?, ? FROM threads WHERE id = ?
      `)
        .run(Date.now(), entries.size, Number(Boolean(persistedReason)), persistedReason, threadId)
      if (!inserted.changes) return
      const insert = this.db.prepare(
        'INSERT INTO thread_artifact_baseline_entries (thread_id, logical_path, mtime_ms, size_bytes, content_hash) VALUES (?, ?, ?, ?, ?)'
      )
      for (const [path, file] of entries)
        insert.run(threadId, path, file.mtimeMs, file.sizeBytes, file.contentHash ?? null)
    })
  }

  fingerprints(threadId: string) {
    const rows = this.db
      .prepare(
        'SELECT logical_path AS path, mtime_ms AS mtimeMs, size_bytes AS sizeBytes, content_hash AS contentHash FROM thread_artifact_baseline_entries WHERE thread_id = ?'
      )
      .all(threadId) as unknown as (ArtifactFingerprint & { path: string })[]
    return new Map(rows.map(({ path, ...fp }) => [path, fp]))
  }

  rows(threadId: string, directAgentId: string | null = null) {
    return this.db
      .prepare(`${ARTIFACT_SELECT} WHERE thread_id = ? AND ${directOwnership}`)
      .all(threadId, directAgentId, directAgentId) as unknown as ArtifactRow[]
  }

  getArtifactById(threadId: string, artifactId: string, directAgentId: string | null = null) {
    return this.db
      .prepare(`${ARTIFACT_SELECT} WHERE thread_id = ? AND id = ? AND ${directOwnership}`)
      .get(threadId, artifactId, directAgentId, directAgentId) as ArtifactRow | undefined
  }

  getArtifactByPath(threadId: string, logicalPath: string, directAgentId: string | null = null) {
    return this.db
      .prepare(`${ARTIFACT_SELECT} WHERE thread_id = ? AND logical_path = ? AND ${directOwnership}`)
      .get(threadId, logicalPath, directAgentId, directAgentId) as ArtifactRow | undefined
  }

  noteUnchangedContents(threadId: string, path: string, mtimeMs: number, baseline: boolean) {
    const table = baseline ? 'thread_artifact_baseline_entries' : 'thread_artifacts'
    this.db
      .prepare(`UPDATE ${table} SET mtime_ms = ? WHERE thread_id = ? AND logical_path = ?`)
      .run(mtimeMs, threadId, path)
  }

  recordChanges(
    thread: Thread,
    changes: readonly {
      path: string
      file: ArtifactFingerprint
      status: ArtifactStatus
      actor: ArtifactActor
    }[]
  ): RecordedArtifactChange[] {
    const now = Date.now()
    const recorded: RecordedArtifactChange[] = []
    withTransaction(this.db, () => {
      if (!this.canTrack(thread.id)) return
      const upsert = this.db.prepare(`
        INSERT INTO thread_artifacts (
          id, thread_id, project_id, logical_path, category, status, size_bytes, mtime_ms, content_hash,
          created_by_kind, created_by_agent_id, created_at, created_turn_id, created_message_id,
          updated_by_kind, updated_by_agent_id, updated_at, latest_turn_id, latest_message_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id, logical_path) DO UPDATE SET
          category=excluded.category, status=excluded.status, size_bytes=excluded.size_bytes,
          mtime_ms=excluded.mtime_ms, content_hash=excluded.content_hash,
          updated_by_kind=excluded.updated_by_kind, updated_by_agent_id=excluded.updated_by_agent_id,
          updated_at=excluded.updated_at, latest_turn_id=excluded.latest_turn_id,
          latest_message_id=excluded.latest_message_id, dismissed=0
        RETURNING id
      `)
      const writeEvent = this.db.prepare(`
        INSERT INTO thread_artifact_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET action=excluded.action, occurred_at=excluded.occurred_at
      `)
      for (const { path, file, status, actor } of changes) {
        const { kind, agentId, turnId } = actor
        const { id } = upsert.get(
          randomUUID(),
          thread.id,
          thread.projectId,
          path,
          classifyArtifactCategory(path),
          status,
          file.sizeBytes,
          file.mtimeMs,
          file.contentHash ?? null,
          kind,
          agentId,
          now,
          turnId,
          turnId,
          kind,
          agentId,
          now,
          turnId,
          turnId
        ) as { id: string }
        const eventId = JSON.stringify([id, artifactTurnKey(turnId, kind, now)])
        writeEvent.run(eventId, id, thread.id, turnId, turnId, kind, agentId, status, now)
        recorded.push({ id, path, status, actor })
      }
    })
    return recorded
  }

  linkPublications(
    threadId: string,
    turnId: string,
    publications: readonly { id: string; content: string }[]
  ) {
    if (!publications.length) return
    const rows = this.db
      .prepare(`
      SELECT a.id, a.logical_path AS path FROM thread_artifacts a
      JOIN thread_artifact_events e ON e.artifact_id = a.id WHERE e.thread_id = ? AND e.turn_id = ?
    `)
      .all(threadId, turnId) as { id: string; path: string }[]
    withTransaction(this.db, () => {
      for (const row of rows) {
        const match = publications.find(
          ({ content }) => content.includes(row.path) || content.includes(posix.basename(row.path))
        )
        const messageId = (match ?? publications.at(-1))!.id
        this.db
          .prepare(
            'UPDATE thread_artifact_events SET message_id = ? WHERE artifact_id = ? AND turn_id = ?'
          )
          .run(messageId, row.id, turnId)
        this.db
          .prepare(
            `UPDATE thread_artifacts
             SET latest_message_id = CASE WHEN latest_turn_id = ? THEN ? ELSE latest_message_id END,
                 created_message_id = CASE WHEN created_turn_id = ? THEN ? ELSE created_message_id END
             WHERE id = ?`
          )
          .run(turnId, messageId, turnId, messageId, row.id)
      }
    })
  }

  dismiss(threadId: string, id: string, directAgentId: string | null = null) {
    return Boolean(
      this.db
        .prepare(
          `UPDATE thread_artifacts SET dismissed = 1 WHERE thread_id = ? AND id = ? AND status = 'deleted' AND ${directOwnership}`
        )
        .run(threadId, id, directAgentId, directAgentId).changes
    )
  }

  response(
    threadId: string,
    hasGitRepos: boolean,
    singleMount?: string,
    currentLimit?: ThreadArtifactsResponse['truncateReason'],
    directAgentId: string | null = null
  ): ThreadArtifactsResponse {
    const baseline = this.getBaseline(threadId)
    const artifacts: ThreadArtifact[] = []
    const categoryCounts = createEmptyCategoryCounts()
    let totalCount = 0
    let deliverableCount = 0
    let deletedCount = 0

    const revisionRows = this.db
      .prepare(
        'SELECT artifact_id AS artifactId, COUNT(*) AS cnt FROM thread_artifact_revisions WHERE thread_id = ? GROUP BY artifact_id'
      )
      .all(threadId) as { artifactId: string; cnt: number }[]
    const revisionCounts = new Map(revisionRows.map((row) => [row.artifactId, row.cnt]))

    const lineage = new Map<string, ArtifactLineageEvent[]>()
    const events = this.db
      .prepare(`
      SELECT id, artifact_id AS artifactId, turn_id AS turnId, message_id AS messageId,
        author_kind AS authorKind, agent_id AS agentId, action, occurred_at AS occurredAt
      FROM thread_artifact_events WHERE thread_id = ? ORDER BY occurred_at ASC
    `)
      .all(threadId) as unknown as (ArtifactLineageEvent & { artifactId: string })[]
    for (const { artifactId, ...event } of events) {
      const trail = lineage.get(artifactId) ?? []
      trail.push(event)
      lineage.set(artifactId, trail)
    }

    for (const {
      dismissed,
      category: _storedCategory,
      contentHash: _contentHash,
      ...row
    } of this.rows(threadId, directAgentId)) {
      if (dismissed) continue
      const category = classifyArtifactCategory(row.logicalPath)
      const isDeliverable = isDeliverableCategory(category)
      if (row.status === 'deleted') {
        deletedCount++
      } else {
        totalCount++
        categoryCounts[category]++
        if (isDeliverable) deliverableCount++
      }
      const history = lineage.get(row.id) ?? []
      const firstOwnedIndex = directAgentId
        ? history.findIndex(
            (event) =>
              event.authorKind === 'agent' &&
              event.agentId === directAgentId &&
              event.turnId !== null
          )
        : 0
      const trail = history.slice(Math.max(0, firstOwnedIndex))
      const first = trail[0]
      const displayPath = displayWorkspacePath(row.logicalPath, singleMount)
      artifacts.push({
        ...row,
        category,
        isDeliverable,
        revisionCount: revisionCounts.get(row.id) ?? 0,
        displayPath,
        mtimeMs: Math.max(0, Math.trunc(row.mtimeMs)),
        fileName: posix.basename(displayPath),
        directory: posix.dirname(displayPath),
        extension: posix.extname(displayPath).toLowerCase(),
        ...(directAgentId &&
          first && {
            createdByKind: first.authorKind,
            createdByAgentId: first.agentId,
            createdAt: first.occurredAt,
            createdTurnId: first.turnId,
            createdMessageId: first.messageId
          }),
        lineage: trail
      })
    }

    artifacts.sort((a, b) => b.updatedAt - a.updatedAt || a.fileName.localeCompare(b.fileName))
    const truncateReason = currentLimit === 'file_limit' ? 'file_limit' : undefined

    return {
      threadId,
      hasGitRepos,
      baselineReady: Boolean(baseline || directAgentId),
      baselineFileCount: baseline?.baselineFileCount ?? 0,
      truncated: Boolean(truncateReason),
      truncateReason,
      artifacts,
      totalCount,
      deliverableCount,
      codeCount: totalCount - deliverableCount,
      deletedCount,
      totalDeliverables: deliverableCount,
      hiddenNonDeliverableCount: 0,
      categoryCounts,
      turns: buildArtifactTimelineTurns(artifacts)
    }
  }

  count(threadId: string, directAgentId: string | null = null, deliverableOnly = false) {
    const filter = deliverableOnly
      ? "AND category IN ('doc', 'web', 'image', 'video', 'chart', 'data')"
      : ''
    return (
      this.db
        .prepare(
          `SELECT count(*) AS count FROM thread_artifacts
           WHERE thread_id = ? AND status != 'deleted' AND dismissed = 0 ${filter} AND ${directOwnership}`
        )
        .get(threadId, directAgentId, directAgentId) as { count: number }
    ).count
  }

  deliverableCount(threadId: string, directAgentId: string | null = null) {
    return this.count(threadId, directAgentId, true)
  }
}
