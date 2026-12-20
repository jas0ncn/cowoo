import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { MemoryView } from '@cowoo/shared'
import type { MemoryReaderStore } from './memory-reader.js'
import type { MemoryExposureContext } from './memory-context-types.js'

export const MAX_OWNER_MEMORY_CANDIDATES = 256

interface CandidateRow {
  readonly id: string
  readonly contextProjectId: string | null
}

function termClauses(terms: readonly string[]): {
  readonly score: string
  readonly match: string
  readonly scoreParameters: SQLInputValue[]
  readonly matchParameters: SQLInputValue[]
} {
  if (terms.length === 0) {
    return { score: '0', match: '0', scoreParameters: [], matchParameters: [] }
  }

  const scoreParameters: SQLInputValue[] = []
  const matchParameters: SQLInputValue[] = []
  const score: string[] = []
  const match: string[] = []
  for (const term of terms) {
    const lower = term.toLowerCase()
    scoreParameters.push(lower, lower)
    score.push(
      `(CASE WHEN instr(lower(json_extract(m.data, '$.title')), ?) > 0 THEN 3 ELSE 0 END + ` +
        `CASE WHEN instr(lower(json_extract(m.data, '$.content')), ?) > 0 THEN 1 ELSE 0 END)`
    )
    matchParameters.push(lower, lower)
    match.push(
      `(instr(lower(json_extract(m.data, '$.title')), ?) > 0 OR ` +
        `instr(lower(json_extract(m.data, '$.content')), ?) > 0)`
    )
  }

  return {
    score: score.join(' + '),
    match: `(${match.join(' OR ')})`,
    scoreParameters,
    matchParameters
  }
}

function queryCandidateRows(
  db: DatabaseSync,
  terms: readonly string[],
  now: number
): CandidateRow[] {
  const clauses = termClauses(terms)
  const sql = `
    SELECT m.id AS id,
      CASE
        WHEN m.project_id IS NOT NULL THEN m.project_id
        WHEN m.owner_type = 'user' AND m.owner_id = 'local' THEN NULL
        WHEN EXISTS (
          SELECT 1 FROM memory_grants g WHERE g.memory_id = m.id AND g.target = ''
        ) THEN NULL
        ELSE (
          SELECT MIN(g.target) FROM memory_grants g
          JOIN projects p ON p.id = g.target AND p.archived_at IS NULL
          WHERE g.memory_id = m.id AND g.target != ''
        )
      END AS contextProjectId,
      CASE
        WHEN m.owner_type = 'user' AND m.owner_id = 'local' AND m.pinned = 1 THEN 1
        ELSE 0
      END AS pinnedOwn,
      (${clauses.score}) AS score,
      m.updated_at AS updatedAt
    FROM memories m
    WHERE m.status = 'active'
      AND (m.expires_at IS NULL OR m.expires_at > ?)
      AND (
        (
          m.project_id IS NULL AND (
            (m.owner_type = 'user' AND m.owner_id = 'local')
            OR EXISTS (SELECT 1 FROM memory_grants g WHERE g.memory_id = m.id)
          )
        )
        OR (
          m.project_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM projects p
            WHERE p.id = m.project_id AND p.archived_at IS NULL
          )
          AND (
            (m.owner_type = 'user' AND m.owner_id = 'local')
            OR EXISTS (
              SELECT 1 FROM memory_grants g
              WHERE g.memory_id = m.id AND (g.target = '' OR g.target = m.project_id)
            )
          )
        )
      )
      AND (
        ${clauses.match}
        OR (m.owner_type = 'user' AND m.owner_id = 'local' AND m.pinned = 1)
      )
    ORDER BY pinnedOwn DESC, score DESC, m.updated_at DESC, m.id ASC
    LIMIT ?
  `
  const parameters: SQLInputValue[] = [
    ...clauses.scoreParameters,
    now,
    ...clauses.matchParameters,
    MAX_OWNER_MEMORY_CANDIDATES
  ]
  return db.prepare(sql).all(...parameters) as unknown as CandidateRow[]
}

export function collectOwnerCandidates(
  reader: MemoryReaderStore,
  db: DatabaseSync,
  terms: readonly string[],
  now: number
): { readonly items: MemoryView[]; readonly contexts: Map<string, MemoryExposureContext> } {
  const items = new Map<string, MemoryView>()
  const contexts = new Map<string, MemoryExposureContext>()
  for (const candidate of queryCandidateRows(db, terms, now)) {
    const actor = candidate.contextProjectId
      ? ({ role: 'woo', projectId: candidate.contextProjectId } as const)
      : ({ role: 'woo' } as const)
    const item = reader.get(actor, candidate.id)
    if (!item || items.has(item.id)) {
      continue
    }

    items.set(item.id, item)
    contexts.set(
      item.id,
      candidate.contextProjectId ? { projectId: candidate.contextProjectId } : {}
    )
  }

  return { items: [...items.values()], contexts }
}
