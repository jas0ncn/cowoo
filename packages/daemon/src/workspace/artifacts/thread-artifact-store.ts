import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  artifactTurnKey,
  buildArtifactTimelineTurns,
  classifyArtifactCategory,
  displayWorkspacePath,
  type ArtifactAuthorKind,
  type ArtifactLineageEvent,
  type ArtifactStatus,
  type ThreadArtifact,
  type ThreadArtifactsResponse,
  type Thread
} from '@cowoo/shared'
import { withTransaction } from '../../db/row-mappers.js'
import type { ArtifactFingerprint } from './thread-artifact-baseline.js'

export interface ArtifactActor {
  kind: ArtifactAuthorKind
  agentId: string | null
  turnId: string | null
}

interface Baseline {
  baselineFileCount: number
  truncateReason: ThreadArtifactsResponse['truncateReason'] | null
}

type ArtifactRow = Omit<
  ThreadArtifact,
  'lineage' | 'category' | 'displayPath' | 'fileName' | 'extension' | 'directory'
> &
  ArtifactFingerprint & { category: ThreadArtifact['category'] | null; dismissed: number }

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
      .prepare(`
      SELECT baseline_file_count AS baselineFileCount, truncate_reason AS truncateReason
      FROM thread_artifact_baselines WHERE thread_id = ?
    `)
      .get(threadId) as Baseline | undefined
  }

  saveBaseline(
    threadId: string,
    entries: Map<string, ArtifactFingerprint>,
    truncateReason: Baseline['truncateReason']
  ) {
    withTransaction(this.db, () => {
      const inserted = this.db
        .prepare(`
        INSERT OR IGNORE INTO thread_artifact_baselines
          (thread_id, captured_at, baseline_file_count, truncated, truncate_reason)
        SELECT id, ?, ?, ?, ? FROM threads WHERE id = ?
      `)
        .run(
          Date.now(),
          entries.size,
          Number(Boolean(truncateReason)),
          truncateReason ?? null,
          threadId
        )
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
      .prepare(`
      SELECT logical_path AS path, mtime_ms AS mtimeMs, size_bytes AS sizeBytes, content_hash AS contentHash
      FROM thread_artifact_baseline_entries WHERE thread_id = ?
    `)
      .all(threadId) as unknown as (ArtifactFingerprint & { path: string })[]
    return new Map(rows.map(({ path, ...fingerprint }) => [path, fingerprint]))
  }

  rows(threadId: string, directAgentId: string | null = null) {
    return this.db
      .prepare(`
      SELECT id, thread_id AS threadId, project_id AS projectId, logical_path AS logicalPath,
        category, status, size_bytes AS sizeBytes, mtime_ms AS mtimeMs, content_hash AS contentHash, dismissed,
        created_by_kind AS createdByKind, created_by_agent_id AS createdByAgentId,
        created_at AS createdAt, created_turn_id AS createdTurnId, created_message_id AS createdMessageId,
        updated_by_kind AS updatedByKind, updated_by_agent_id AS updatedByAgentId,
        updated_at AS updatedAt, latest_turn_id AS latestTurnId, latest_message_id AS latestMessageId
      FROM thread_artifacts WHERE thread_id = ? AND ${directOwnership}
    `)
      .all(threadId, directAgentId, directAgentId) as unknown as ArtifactRow[]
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
  ) {
    const now = Date.now()
    withTransaction(this.db, () => {
      if (!this.canTrack(thread.id)) return
      const upsert = this.db.prepare(`
        INSERT INTO thread_artifacts (
          id, thread_id, project_id, logical_path, category, status, size_bytes, mtime_ms, content_hash,
          created_by_kind, created_by_agent_id, created_at, created_turn_id, created_message_id,
          updated_by_kind, updated_by_agent_id, updated_at, latest_turn_id, latest_message_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id, logical_path) DO UPDATE SET
          status=excluded.status, size_bytes=excluded.size_bytes, mtime_ms=excluded.mtime_ms, content_hash=excluded.content_hash,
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
      }
    })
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
            'UPDATE thread_artifacts SET latest_message_id = ? WHERE id = ? AND latest_turn_id = ?'
          )
          .run(messageId, row.id, turnId)
        this.db
          .prepare(
            'UPDATE thread_artifacts SET created_message_id = ? WHERE id = ? AND created_turn_id = ?'
          )
          .run(messageId, row.id, turnId)
      }
    })
  }

  dismiss(threadId: string, id: string, directAgentId: string | null = null) {
    return Boolean(
      this.db
        .prepare(`
      UPDATE thread_artifacts SET dismissed = 1 WHERE thread_id = ? AND id = ? AND status = 'deleted'
        AND ${directOwnership}
    `)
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
    const categoryCounts = { doc: 0, web: 0, image: 0, video: 0, chart: 0, data: 0 }
    let totalDeliverables = 0
    let hiddenNonDeliverableCount = 0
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
    for (const { dismissed, category, contentHash: _contentHash, ...row } of this.rows(
      threadId,
      directAgentId
    )) {
      if (dismissed) continue
      if (!category) {
        if (row.status !== 'deleted') hiddenNonDeliverableCount++
        continue
      }
      if (row.status !== 'deleted') totalDeliverables++
      categoryCounts[category]++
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
    const truncateReason = currentLimit ?? baseline?.truncateReason ?? undefined
    return {
      threadId,
      hasGitRepos,
      baselineReady: Boolean(baseline || directAgentId),
      baselineFileCount: baseline?.baselineFileCount ?? 0,
      truncated: Boolean(truncateReason),
      truncateReason,
      totalDeliverables,
      hiddenNonDeliverableCount,
      categoryCounts,
      turns: buildArtifactTimelineTurns(artifacts)
    }
  }

  count(threadId: string, directAgentId: string | null = null) {
    return (
      this.db
        .prepare(`
      SELECT count(*) AS count FROM thread_artifacts
      WHERE thread_id = ? AND category IS NOT NULL AND status != 'deleted' AND dismissed = 0
        AND ${directOwnership}
    `)
        .get(threadId, directAgentId, directAgentId) as { count: number }
    ).count
  }
}
