import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import {
  MemoryQuerySchema,
  MemorySubjectSchema,
  type MemoryQuery,
  type MemoryPage,
  type MemoryView,
  type MemoryRecord,
  type MemorySubject
} from '@cowoo/shared'

export function currentWooPreference(item: MemoryView, now: number) {
  return (
    'shared' in item ||
    item.pinned ||
    item.source !== 'inferred' ||
    (item.kind !== 'preference' && item.kind !== 'constraint') ||
    now - item.updatedAt < 90 * 86400000
  )
}

export const localOwner = { ownerType: 'user', ownerId: 'local' } as const
// Construct only from authenticated daemon context. No wire schema accepts a reader.
export type MemoryReader =
  | { role: 'desktop'; subject: MemorySubject }
  | { role: 'woo'; projectId?: string; allProjects?: true }
  | { role: 'agent'; agentId: string; projectId: string }
  | { role: 'denied' }

export class MemoryError extends Error {
  constructor(readonly status: 'invalid' | 'conflict' | 'forbidden' | 'not_found') {
    super(status)
  }
}

export function validProject(db: DatabaseSync, id: string) {
  return !!id && !!db.prepare('SELECT 1 FROM projects WHERE id=? AND archived_at IS NULL').get(id)
}

export function validAgent(db: DatabaseSync, agentId: string, projectId?: string) {
  return !!db
    .prepare(`SELECT 1 FROM agents WHERE id=? AND archived_at IS NULL AND
 (project_id IS ? OR (project_id IS NULL AND EXISTS(
 SELECT 1 FROM project_global_agents WHERE agent_id=agents.id AND project_id=?)))`)
    .get(agentId, projectId ?? null, projectId ?? null)
}

// Only the authenticated Woo owner can union project audiences. Use before ranking or paging.
export const ownerVisibilitySql = `
  m.status='active'
  AND (m.project_id IS NULL OR EXISTS(
    SELECT 1 FROM projects p WHERE p.id=m.project_id AND p.archived_at IS NULL
  ))
  AND ((m.owner_type='user' AND m.owner_id='local') OR (
    m.owner_type='agent' AND EXISTS(
      SELECT 1 FROM agents a WHERE a.id=m.owner_id AND a.archived_at IS NULL
      AND (a.project_id IS m.project_id OR (a.project_id IS NULL AND EXISTS(
        SELECT 1 FROM project_global_agents l WHERE l.agent_id=a.id AND l.project_id=m.project_id
      )))
    ) AND EXISTS(
      SELECT 1 FROM memory_grants g WHERE g.memory_id=m.id
      AND (g.target='' OR ((m.project_id IS NULL OR m.project_id=g.target) AND EXISTS(
        SELECT 1 FROM projects p WHERE p.id=g.target AND p.archived_at IS NULL
      )))
    )
  ))`

export class MemoryReaderStore {
  constructor(
    protected readonly db: DatabaseSync,
    protected readonly now: () => number = Date.now
  ) {}
  get(actor: MemoryReader, id: string): MemoryView | null {
    if (!id) return null
    return this.read(actor, { limit: 1 }, id).items[0] ?? null
  }
  list(actor: MemoryReader, query: MemoryQuery = {}): MemoryPage {
    return this.read(actor, query)
  }
  search(actor: MemoryReader, query: string, options: Omit<MemoryQuery, 'query'> = {}) {
    return this.read(actor, { ...options, query })
  }
  private read(actor: MemoryReader, input: MemoryQuery, requestedId?: string): MemoryPage {
    const q = MemoryQuerySchema.parse(input)
    const empty = { items: [], nextOffset: null }
    let subject: MemorySubject
    let project: string | undefined
    switch (actor.role) {
      case 'desktop':
        subject = MemorySubjectSchema.parse(actor.subject)
        break
      case 'woo':
        subject = localOwner
        project = actor.projectId
        break
      case 'agent':
        if (!actor.projectId || !validAgent(this.db, actor.agentId, actor.projectId)) return empty
        subject = { ownerType: 'agent', ownerId: actor.agentId }
        project = actor.projectId
        break
      default:
        return empty
    }
    if (project !== undefined && !validProject(this.db, project)) return empty
    const args: SQLInputValue[] = [subject.ownerType, subject.ownerId]
    const filters: string[] = []
    if (requestedId) {
      filters.push("m.id=? AND m.status!='forgotten'")
      args.push(requestedId)
    } else {
      filters.push('m.status=?')
      args.push(q.status)
    }
    if (actor.role === 'desktop') filters.push('own')
    else if (actor.role === 'woo' && actor.allProjects && !project) {
      filters.push(ownerVisibilitySql, '(m.expires_at IS NULL OR m.expires_at>?)')
      args.push(this.now())
    } else {
      filters.push(
        '(m.project_id IS NULL OR m.project_id=?)',
        '(m.expires_at IS NULL OR m.expires_at>?)'
      )
      args.push(project ?? null, this.now())
      const own =
        actor.role === 'woo'
          ? "(own AND m.status IN ('candidate','active'))"
          : "(own AND m.status='active')"
      filters.push(`(${own} OR (m.status='active' AND EXISTS(
 SELECT 1 FROM memory_grants g WHERE g.memory_id=m.id AND g.target IN ('',?)
 ) AND (m.owner_type='user' OR EXISTS(
   SELECT 1 FROM agents a WHERE a.id=m.owner_id AND a.archived_at IS NULL AND
   (a.project_id IS m.project_id OR (a.project_id IS NULL AND EXISTS(
     SELECT 1 FROM project_global_agents link WHERE link.agent_id=a.id AND link.project_id=m.project_id
   )))
 ))))`)
      args.push(project ?? null)
    }
    if (q.projectId !== undefined) {
      filters.push('own AND m.project_id IS ?')
      args.push(q.projectId)
    }
    if (q.key !== undefined) {
      filters.push('own AND m.entry_key=?')
      args.push(q.key)
    }
    if (q.pinned !== undefined) {
      filters.push('own AND m.pinned=?')
      args.push(Number(q.pinned))
    }
    if (q.visibility) {
      if (actor.role !== 'desktop') throw new MemoryError('forbidden')
      filters.push(
        `${q.visibility === 'private' ? 'NOT ' : ''}EXISTS(SELECT 1 FROM memory_grants g WHERE g.memory_id=m.id)`
      )
    }
    if (q.query) {
      const tokens = q.query.match(/[\p{L}\p{N}]+/gu)
      if (!tokens) return empty
      // FTS tokenizes uninterrupted CJK runs as one word. Preserve literal substring matches.
      if (
        q.status !== 'active' ||
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(q.query)
      ) {
        filters.push(
          "(instr(lower(json_extract(m.data,'$.title')),lower(?)) OR instr(lower(json_extract(m.data,'$.content')),lower(?)))"
        )
        args.push(q.query, q.query)
      } else {
        filters.push('m.rowid IN (SELECT rowid FROM memory_fts WHERE memory_fts MATCH ?)')
        args.push(tokens.map((t) => '"' + t + '"').join(' AND '))
      }
    }
    // Order only by row-local signals. Global FTS ranks would depend on hidden documents.
    const rows = this.db
      .prepare(`SELECT m.data,(m.owner_type=? AND m.owner_id=?) AS own
 FROM memories m WHERE ${filters.join(' AND ')}
 ORDER BY (own AND m.pinned) DESC,m.updated_at DESC,m.id LIMIT ? OFFSET ?`)
      .all(...args, q.limit + 1, q.offset)
    const items = rows.slice(0, q.limit).map((row): MemoryView => {
      const r = JSON.parse(String(row.data)) as MemoryRecord
      if (row.own) return r
      const { id, title, content, revision, kind, form, expiresAt } = r
      return { id, title, content, revision, kind, form, expiresAt, shared: true }
    })
    return { items, nextOffset: rows.length > q.limit ? q.offset + q.limit : null }
  }
  // Expiry and project membership can change without a memory event.
  stillVisible(actor: MemoryReader, exposure: Pick<MemoryView, 'id' | 'revision'>) {
    const item = this.get(actor, exposure.id)
    if (
      item?.revision === exposure.revision &&
      (actor.role !== 'woo' || currentWooPreference(item, this.now())) &&
      ('shared' in item || item.status === 'active') &&
      (item.expiresAt === null || item.expiresAt > this.now())
    ) {
      return true
    }
    if (actor.role === 'woo') {
      const candidate = this.get({ role: 'desktop', subject: localOwner }, exposure.id)
      if (
        candidate &&
        !('shared' in candidate) &&
        candidate.status === 'candidate' &&
        candidate.revision === exposure.revision &&
        (candidate.expiresAt === null || candidate.expiresAt > this.now()) &&
        (candidate.projectId == null ||
          (validProject(this.db, candidate.projectId) &&
            (actor.allProjects || candidate.projectId === (actor.projectId ?? null))))
      ) {
        return true
      }
    }
    return false
  }
  // A conservative epoch. D can compare only previously exposed revisions to avoid needless resets.
  epoch() {
    return Number(this.db.prepare('SELECT max(seq) AS epoch FROM memory_events').get()?.epoch ?? 0)
  }
}
