import type {
  GitAttributionAuthorKind,
  GitAttributionLineRange,
  GitDiffLineAttribution,
  GitFileAttributionSummary
} from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

interface AttributionDbRow {
  id: string
  project_id: string
  repo_realpath: string
  file_path: string
  head_sha: string
  author_kind: GitAttributionAuthorKind
  agent_id: string | null
  thread_id: string | null
  message_id: string | null
  ranges_json: string
  updated_at: number
  agent_name: string | null
  thread_title: string | null
  direct_agent_id: string | null
}

export interface StoredFileAttribution {
  readonly id: string
  readonly projectId: string
  readonly repoRealpath: string
  readonly filePath: string
  readonly headSha: string
  readonly authorKind: GitAttributionAuthorKind
  readonly agentId: string | null
  readonly agentName: string | null
  readonly threadId: string | null
  readonly threadTitle: string | null
  readonly isDirectThread: boolean
  readonly messageId: string | null
  readonly ranges: GitAttributionLineRange[]
  readonly updatedAt: number
}

export function normalizeLineRanges(
  ranges: readonly GitAttributionLineRange[]
): GitAttributionLineRange[] {
  const valid = ranges
    .filter((r) => r.start >= 1 && r.end >= r.start)
    .toSorted((a, b) => a.side.localeCompare(b.side) || a.start - b.start || a.end - b.end)
  const merged: GitAttributionLineRange[] = []
  for (const item of valid) {
    const prev = merged.at(-1)
    if (prev && prev.side === item.side && item.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, item.end)
    } else {
      merged.push({ ...item })
    }
  }
  return merged
}

export function subtractLineRanges(
  existing: readonly GitAttributionLineRange[],
  removed: readonly GitAttributionLineRange[]
): GitAttributionLineRange[] {
  if (removed.length === 0) return normalizeLineRanges(existing)
  let current = normalizeLineRanges(existing)
  for (const cut of removed) {
    const next: GitAttributionLineRange[] = []
    for (const seg of current) {
      if (seg.side !== cut.side || seg.end < cut.start || seg.start > cut.end) {
        next.push(seg)
        continue
      }
      if (seg.start < cut.start) next.push({ side: seg.side, start: seg.start, end: cut.start - 1 })
      if (seg.end > cut.end) next.push({ side: seg.side, start: cut.end + 1, end: seg.end })
    }
    current = next
  }
  return current
}

function countRangeLines(ranges: readonly GitAttributionLineRange[]): number {
  let total = 0
  for (const r of ranges) total += r.end - r.start + 1
  return total
}

function mapRow(row: AttributionDbRow): StoredFileAttribution {
  let ranges: GitAttributionLineRange[] = []
  try {
    ranges = JSON.parse(row.ranges_json) as GitAttributionLineRange[]
  } catch {
    ranges = []
  }
  return {
    id: row.id,
    projectId: row.project_id,
    repoRealpath: row.repo_realpath,
    filePath: row.file_path,
    headSha: row.head_sha,
    authorKind: row.author_kind,
    agentId: row.agent_id,
    agentName: row.agent_name,
    threadId: row.thread_id,
    threadTitle: row.thread_title,
    isDirectThread: Boolean(row.direct_agent_id),
    messageId: row.message_id,
    ranges: normalizeLineRanges(ranges),
    updatedAt: row.updated_at
  }
}

const SELECT_ENRICHED = `
  SELECT a.*,
         ag.name AS agent_name,
         t.title AS thread_title,
         t.direct_agent_id AS direct_agent_id
  FROM git_change_attributions a
  LEFT JOIN agents ag ON ag.id = a.agent_id
  LEFT JOIN threads t ON t.id = a.thread_id
`

export function listFileAttributions(
  db: DatabaseSync,
  repoRealpath: string,
  filePath: string,
  headSha?: string
): StoredFileAttribution[] {
  const rows = (headSha
    ? db
        .prepare(
          `${SELECT_ENRICHED}
             WHERE a.repo_realpath = ? AND a.file_path = ? AND a.head_sha = ?
             ORDER BY a.updated_at DESC`
        )
        .all(repoRealpath, filePath, headSha)
    : db
        .prepare(
          `${SELECT_ENRICHED}
             WHERE a.repo_realpath = ? AND a.file_path = ?
             ORDER BY a.updated_at DESC`
        )
        .all(repoRealpath, filePath)) as unknown as AttributionDbRow[]
  return rows.map(mapRow)
}

export function listRepoAttributionSummaries(
  db: DatabaseSync,
  repoRealpath: string,
  headSha: string
): Map<string, GitFileAttributionSummary[]> {
  const rows = db
    .prepare(
      `${SELECT_ENRICHED}
       WHERE a.repo_realpath = ? AND a.head_sha = ?
       ORDER BY a.updated_at DESC`
    )
    .all(repoRealpath, headSha) as unknown as AttributionDbRow[]

  const byFile = new Map<string, GitFileAttributionSummary[]>()
  for (const row of rows) {
    const mapped = mapRow(row)
    const linesChanged = countRangeLines(mapped.ranges)
    if (linesChanged === 0) continue
    const list = byFile.get(mapped.filePath) ?? []
    list.push({
      authorKind: mapped.authorKind,
      agentId: mapped.agentId,
      agentName: mapped.agentName,
      threadId: mapped.threadId,
      threadTitle: mapped.threadTitle,
      isDirectThread: mapped.isDirectThread,
      messageId: mapped.messageId,
      linesChanged,
      updatedAt: mapped.updatedAt
    })
    byFile.set(mapped.filePath, list)
  }
  return byFile
}

export function listFileLineAttributions(
  db: DatabaseSync,
  repoRealpath: string,
  filePath: string,
  headSha: string
): GitDiffLineAttribution[] {
  const stored = listFileAttributions(db, repoRealpath, filePath, headSha)
  const items: GitDiffLineAttribution[] = []
  for (const entry of stored) {
    for (const range of entry.ranges) {
      items.push({
        authorKind: entry.authorKind,
        agentId: entry.agentId,
        agentName: entry.agentName,
        threadId: entry.threadId,
        threadTitle: entry.threadTitle,
        isDirectThread: entry.isDirectThread,
        messageId: entry.messageId,
        side: range.side,
        startLine: range.start,
        endLine: range.end,
        updatedAt: entry.updatedAt
      })
    }
  }
  return items.toSorted((a, b) => a.startLine - b.startLine || b.updatedAt - a.updatedAt)
}

export function upsertFileAttributionRanges(
  db: DatabaseSync,
  input: {
    readonly projectId: string
    readonly repoRealpath: string
    readonly filePath: string
    readonly headSha: string
    readonly authorKind: GitAttributionAuthorKind
    readonly agentId: string | null
    readonly threadId: string | null
    readonly messageId: string | null
    readonly newRanges: readonly GitAttributionLineRange[]
    readonly remapExisting?: (
      ranges: readonly GitAttributionLineRange[]
    ) => GitAttributionLineRange[]
    readonly now?: number
  }
): void {
  const normalizedNew = normalizeLineRanges(input.newRanges)
  if (normalizedNew.length === 0) return
  const now = input.now ?? Date.now()

  // Remove stale rows from older HEAD commits for this file.
  db.prepare(
    'DELETE FROM git_change_attributions WHERE repo_realpath = ? AND file_path = ? AND head_sha != ?'
  ).run(input.repoRealpath, input.filePath, input.headSha)

  const existing = listFileAttributions(db, input.repoRealpath, input.filePath, input.headSha)
  let matchedRow: StoredFileAttribution | null = null

  for (const row of existing) {
    const isSameOrigin =
      row.authorKind === input.authorKind &&
      row.agentId === input.agentId &&
      row.threadId === input.threadId
    const remapped = input.remapExisting ? input.remapExisting(row.ranges) : row.ranges
    const remaining = subtractLineRanges(remapped, normalizedNew)

    if (isSameOrigin) {
      matchedRow = { ...row, ranges: remaining }
      continue
    }

    if (remaining.length === 0) {
      db.prepare('DELETE FROM git_change_attributions WHERE id = ?').run(row.id)
    } else {
      db.prepare('UPDATE git_change_attributions SET ranges_json = ? WHERE id = ?').run(
        JSON.stringify(remaining),
        row.id
      )
    }
  }

  if (matchedRow) {
    const merged = normalizeLineRanges([...matchedRow.ranges, ...normalizedNew])
    db.prepare(
      `UPDATE git_change_attributions
       SET ranges_json = ?, message_id = COALESCE(?, message_id), updated_at = ?
       WHERE id = ?`
    ).run(JSON.stringify(merged), input.messageId, now, matchedRow.id)
    return
  }

  db.prepare(
    `INSERT INTO git_change_attributions
      (id, project_id, repo_realpath, file_path, head_sha, author_kind, agent_id, thread_id, message_id, ranges_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    input.projectId,
    input.repoRealpath,
    input.filePath,
    input.headSha,
    input.authorKind,
    input.agentId,
    input.threadId,
    input.messageId,
    JSON.stringify(normalizedNew),
    now
  )
}

export function clearRepoAttributions(db: DatabaseSync, repoRealpath: string): void {
  db.prepare('DELETE FROM git_change_attributions WHERE repo_realpath = ?').run(repoRealpath)
}

export function clearFileAttributions(
  db: DatabaseSync,
  repoRealpath: string,
  filePaths: readonly string[]
): void {
  if (filePaths.length === 0) return
  const stmt = db.prepare(
    'DELETE FROM git_change_attributions WHERE repo_realpath = ? AND file_path = ?'
  )
  for (const filePath of filePaths) stmt.run(repoRealpath, filePath)
}

export function pruneRepoAttributions(
  db: DatabaseSync,
  repoRealpath: string,
  headSha: string,
  dirtyPaths: ReadonlySet<string>,
  statusStartedAt: number
): void {
  // A Git status snapshot must not prune attributions written while Git was running.
  db.prepare(
    'DELETE FROM git_change_attributions WHERE repo_realpath = ? AND head_sha != ? AND updated_at < ?'
  ).run(repoRealpath, headSha, statusStartedAt)
  const rows = db
    .prepare(
      'SELECT id, file_path FROM git_change_attributions WHERE repo_realpath = ? AND updated_at < ?'
    )
    .all(repoRealpath, statusStartedAt) as unknown as Array<{ id: string; file_path: string }>
  const del = db.prepare('DELETE FROM git_change_attributions WHERE id = ?')
  for (const row of rows) {
    if (!dirtyPaths.has(row.file_path)) del.run(row.id)
  }
}
