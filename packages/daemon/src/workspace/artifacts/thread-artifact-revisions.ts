import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactAuthorKind, ArtifactRevisionSummary } from '@cowoo/shared'
import { withTransaction } from '../../db/row-mappers.js'
import { threadArtifactRevisionsDir, type CowooPaths } from '../../paths/cowoo-paths.js'
import {
  inferArtifactMimeType,
  MAX_REVISION_BLOB_BYTES,
  MAX_REVISIONS_PER_ARTIFACT,
  MAX_THREAD_REVISION_BYTES,
  pruneRevisionBlobFiles,
  readGitHeadBlob,
  readRegularFileBounded,
  writeContentAddressedBlob
} from './thread-artifact-revision-io.js'

export {
  inferArtifactMimeType,
  MAX_REVISION_BLOB_BYTES,
  MAX_REVISIONS_PER_ARTIFACT,
  MAX_THREAD_REVISION_BYTES
}

interface RevisionRow {
  id: string
  artifactId: string
  revNum: number
  blobHash: string | null
  sizeBytes: number
  mimeType: string
  authorKind: ArtifactAuthorKind
  agentId: string | null
  turnId: string | null
  createdAt: number
}

const REV_SELECT = `
  SELECT id, artifact_id AS artifactId, rev_num AS revNum, blob_hash AS blobHash,
    size_bytes AS sizeBytes, mime_type AS mimeType, author_kind AS authorKind,
    agent_id AS agentId, turn_id AS turnId, created_at AS createdAt
  FROM thread_artifact_revisions`

function rowToSummary(row: RevisionRow): ArtifactRevisionSummary {
  return {
    id: row.id,
    artifactId: row.artifactId,
    revNum: row.revNum,
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
    hasBlob: Boolean(row.blobHash),
    authorKind: row.authorKind,
    agentId: row.agentId,
    turnId: row.turnId,
    createdAt: row.createdAt
  }
}

export class ThreadArtifactRevisionStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths
  ) {}

  hasRevisions(artifactId: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM thread_artifact_revisions WHERE artifact_id = ? LIMIT 1')
        .get(artifactId)
    )
  }

  listRevisions(threadId: string, artifactId: string): ArtifactRevisionSummary[] {
    const rows = this.db
      .prepare(`${REV_SELECT} WHERE thread_id = ? AND artifact_id = ? ORDER BY rev_num DESC`)
      .all(threadId, artifactId) as unknown as RevisionRow[]
    return rows.map(rowToSummary)
  }

  async readRevisionBlob(threadId: string, artifactId: string, revId: string) {
    const row = this.db
      .prepare(`${REV_SELECT} WHERE thread_id = ? AND artifact_id = ? AND id = ?`)
      .get(threadId, artifactId, revId) as unknown as RevisionRow | undefined
    if (!row?.blobHash) return null
    const bytes = await readFile(
      join(threadArtifactRevisionsDir(this.paths, threadId), row.blobHash)
    ).catch(() => null)
    return bytes ? { bytes, mimeType: row.mimeType, revision: rowToSummary(row) } : null
  }

  async recordRevisionFromFile(params: {
    threadId: string
    artifactId: string
    filePath: string
    logicalPath: string
    authorKind: ArtifactAuthorKind
    agentId: string | null
    turnId: string | null
    force?: boolean
  }) {
    const mimeType = inferArtifactMimeType(params.logicalPath)
    const file = await readRegularFileBounded(params.filePath)
    if (!file) return null
    if (!file.bytes) {
      return await this.insertRevisionRow({
        ...params,
        blobHash: null,
        sizeBytes: file.sizeBytes,
        mimeType
      })
    }
    return await this.recordRevisionFromBytes({ ...params, bytes: file.bytes, mimeType })
  }

  async recordRevisionFromBytes(params: {
    threadId: string
    artifactId: string
    bytes: Buffer
    mimeType: string
    authorKind: ArtifactAuthorKind
    agentId: string | null
    turnId: string | null
    createdAt?: number
    force?: boolean
  }) {
    const sizeBytes = params.bytes.byteLength
    const blobHash =
      sizeBytes <= MAX_REVISION_BLOB_BYTES
        ? await writeContentAddressedBlob(
            threadArtifactRevisionsDir(this.paths, params.threadId),
            params.bytes
          )
        : null
    return await this.insertRevisionRow({ ...params, blobHash, sizeBytes })
  }

  async seedHumanBaselineIfNeeded(params: {
    threadId: string
    artifactId: string
    previousContent: string | undefined
    logicalPath: string
  }) {
    if (params.previousContent === undefined || this.hasRevisions(params.artifactId)) return
    await this.recordRevisionFromBytes({
      threadId: params.threadId,
      artifactId: params.artifactId,
      bytes: Buffer.from(params.previousContent, 'utf8'),
      mimeType: inferArtifactMimeType(params.logicalPath),
      authorKind: 'local',
      agentId: null,
      turnId: null,
      createdAt: Date.now() - 1
    })
  }

  async seedGitBaselineIfNeeded(params: {
    threadId: string
    artifactId: string
    repoPath: string
    relPath: string
    logicalPath: string
  }) {
    if (this.hasRevisions(params.artifactId)) return
    const bytes = await readGitHeadBlob(params.repoPath, params.relPath)
    if (!bytes) return
    await this.recordRevisionFromBytes({
      threadId: params.threadId,
      artifactId: params.artifactId,
      bytes,
      mimeType: inferArtifactMimeType(params.logicalPath),
      authorKind: 'local',
      agentId: null,
      turnId: null,
      createdAt: Date.now() - 1
    })
  }

  private async insertRevisionRow(params: {
    threadId: string
    artifactId: string
    blobHash: string | null
    sizeBytes: number
    mimeType: string
    authorKind: ArtifactAuthorKind
    agentId: string | null
    turnId: string | null
    createdAt?: number
    force?: boolean
  }): Promise<ArtifactRevisionSummary | null> {
    let created: RevisionRow | null = null
    let prunedAny = false
    withTransaction(this.db, () => {
      if (
        !this.db
          .prepare('SELECT 1 FROM thread_artifacts WHERE id = ? AND thread_id = ?')
          .get(params.artifactId, params.threadId)
      )
        return

      const latest = this.db
        .prepare(`${REV_SELECT} WHERE artifact_id = ? ORDER BY rev_num DESC LIMIT 1`)
        .get(params.artifactId) as unknown as RevisionRow | undefined

      if (
        !params.force &&
        latest &&
        params.blobHash !== null &&
        latest.blobHash === params.blobHash &&
        latest.sizeBytes === params.sizeBytes
      ) {
        created = latest
        return
      }

      const revNum = (latest?.revNum ?? 0) + 1
      const id = randomUUID()
      const createdAt = params.createdAt ?? Date.now()
      this.db
        .prepare(
          `INSERT INTO thread_artifact_revisions
            (id, artifact_id, thread_id, rev_num, blob_hash, size_bytes, mime_type, author_kind, agent_id, turn_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          params.artifactId,
          params.threadId,
          revNum,
          params.blobHash,
          params.sizeBytes,
          params.mimeType,
          params.authorKind,
          params.agentId,
          params.turnId,
          createdAt
        )
      created = { ...params, id, revNum, createdAt }
      prunedAny = this.pruneQuotas(params.threadId, params.artifactId)
    })

    if (prunedAny) {
      const activeRows = this.db
        .prepare(
          'SELECT DISTINCT blob_hash AS blobHash FROM thread_artifact_revisions WHERE thread_id = ? AND blob_hash IS NOT NULL'
        )
        .all(params.threadId) as { blobHash: string }[]
      void pruneRevisionBlobFiles(
        threadArtifactRevisionsDir(this.paths, params.threadId),
        new Set(activeRows.map((row) => row.blobHash))
      ).catch(() => {})
    }
    return created ? rowToSummary(created) : null
  }

  private pruneQuotas(threadId: string, artifactId: string): boolean {
    let pruned = false
    const overflow = this.db
      .prepare(
        'SELECT id FROM thread_artifact_revisions WHERE artifact_id = ? ORDER BY rev_num DESC LIMIT -1 OFFSET ?'
      )
      .all(artifactId, MAX_REVISIONS_PER_ARTIFACT) as { id: string }[]
    const del = this.db.prepare('DELETE FROM thread_artifact_revisions WHERE id = ?')
    for (const row of overflow) {
      del.run(row.id)
      pruned = true
    }
    if (this.threadDistinctBlobBytes(threadId) <= MAX_THREAD_REVISION_BYTES) return pruned
    const candidates = this.db
      .prepare(`
        SELECT r.id FROM thread_artifact_revisions r
        WHERE r.thread_id = ? AND r.blob_hash IS NOT NULL
          AND r.rev_num < (SELECT MAX(r2.rev_num) FROM thread_artifact_revisions r2 WHERE r2.artifact_id = r.artifact_id)
        ORDER BY r.created_at ASC
      `)
      .all(threadId) as { id: string }[]
    for (const row of candidates) {
      del.run(row.id)
      pruned = true
      if (this.threadDistinctBlobBytes(threadId) <= MAX_THREAD_REVISION_BYTES) break
    }
    return pruned
  }

  private threadDistinctBlobBytes(threadId: string): number {
    const row = this.db
      .prepare(`
        SELECT COALESCE(SUM(size_bytes), 0) AS total FROM (
          SELECT blob_hash, MAX(size_bytes) AS size_bytes
          FROM thread_artifact_revisions
          WHERE thread_id = ? AND blob_hash IS NOT NULL
          GROUP BY blob_hash
        )
      `)
      .get(threadId) as { total: number } | undefined
    return row?.total ?? 0
  }
}
