import type { DatabaseSync } from 'node:sqlite'
import type { MemoryRecord, MemorySubject } from '@cowoo/shared'
import { MemoryStore, type MemoryWriter } from '../memory/memory-store.js'
import { digest, subjectHash } from '../memory/memory-suppression.js'
import {
  MEMORY_INDEX_KEY,
  TOPIC_SLUG_PATTERN,
  memoryEntryScope,
  type MemoryAgent
} from './agent-memory-keys.js'

export type AgentMemoryWriteSource = 'manual' | 'distilled'
export type AgentMemoryEntryState = 'active' | 'archived' | 'forgotten' | 'absent'

export interface AgentMemoryEntrySnapshot {
  readonly content: string | null
  readonly revision: number | null
  readonly state: AgentMemoryEntryState
}

export interface AgentMemoryWritePolicy {
  readonly source?: AgentMemoryWriteSource
  readonly expectedRevision?: number | null
  // Trusted, server-derived owner edit only. Never forward bundle or model input.
  readonly ownerEdit?: boolean
  readonly allowRestore?: boolean
}

export interface AgentMemoryExposureRecord {
  readonly id: string
  readonly revision: number
  readonly shared: false
  readonly projectId?: string
}

function normalizedTombstoneValue(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
}

export function editorFor(agent: MemoryAgent): Extract<MemoryWriter, { role: 'desktop' }> {
  const subject: MemorySubject = { ownerType: 'agent', ownerId: agent.id }
  return { role: 'desktop', subject }
}

export function findRecord(
  store: MemoryStore,
  agent: MemoryAgent,
  key: string,
  status: 'active' | 'archived'
): MemoryRecord | null {
  const page = store.list(editorFor(agent), {
    key,
    projectId: memoryEntryScope(agent) ?? null,
    status,
    limit: 1
  })
  const item = page.items[0]

  return item && 'shared' in item ? null : ((item as MemoryRecord | undefined) ?? null)
}

export function isMemoryKeyTombstoned(db: DatabaseSync, agent: MemoryAgent, key: string): boolean {
  const scope = memoryEntryScope(agent) ?? null
  const subject = subjectHash({ ownerType: 'agent', ownerId: agent.id })
  const value = digest(scope, 'key', normalizedTombstoneValue(key))
  return Boolean(
    db
      .prepare('SELECT 1 FROM memory_tombstones WHERE subject_hash=? AND value_hash=? LIMIT 1')
      .get(subject, value)
  )
}

export function isTombstoned(
  db: DatabaseSync,
  agent: MemoryAgent,
  key: string,
  content: string
): boolean {
  const scope = memoryEntryScope(agent) ?? null
  const subject = subjectHash({ ownerType: 'agent', ownerId: agent.id })
  const check = db.prepare(
    'SELECT 1 FROM memory_tombstones WHERE subject_hash=? AND value_hash=? LIMIT 1'
  )
  const marks = [
    digest(scope, 'key', normalizedTombstoneValue(key)),
    digest(scope, 'text', normalizedTombstoneValue(content))
  ]

  return marks.some((mark) => Boolean(check.get(subject, mark)))
}

export function readEntryContentFromStore(
  store: MemoryStore,
  agent: MemoryAgent,
  key: string
): string | null {
  return findRecord(store, agent, key, 'active')?.content ?? null
}

export function readActiveExposureRecord(
  store: MemoryStore,
  agent: MemoryAgent,
  key: string
): AgentMemoryExposureRecord | null {
  const active = findRecord(store, agent, key, 'active')
  if (!active) return null
  return {
    id: active.id,
    revision: active.revision,
    shared: false,
    ...(active.projectId ? { projectId: active.projectId } : {})
  }
}

export function readEntrySnapshot(
  db: DatabaseSync,
  store: MemoryStore,
  agent: MemoryAgent,
  key: string
): AgentMemoryEntrySnapshot {
  const active = findRecord(store, agent, key, 'active')
  if (active) {
    return { content: active.content, revision: active.revision, state: 'active' }
  }

  const archived = findRecord(store, agent, key, 'archived')
  if (archived) {
    return { content: null, revision: archived.revision, state: 'archived' }
  }

  return {
    content: null,
    revision: null,
    state: isMemoryKeyTombstoned(db, agent, key) ? 'forgotten' : 'absent'
  }
}

export function listTopicKeysFromDatabase(db: DatabaseSync, agent: MemoryAgent): string[] {
  const keys: string[] = []
  const pageSize = 50
  const query = db.prepare(`SELECT entry_key FROM memories
    WHERE owner_type='agent' AND owner_id=? AND project_id IS ? AND status='active'
      AND entry_key IS NOT NULL AND entry_key != ? AND entry_key > ?
    ORDER BY entry_key LIMIT ?`)
  let cursor = ''

  for (;;) {
    const rows = query.all(
      agent.id,
      memoryEntryScope(agent) ?? null,
      MEMORY_INDEX_KEY,
      cursor,
      pageSize
    ) as Array<{ entry_key: string }>
    for (const row of rows) {
      keys.push(row.entry_key)
    }

    if (rows.length < pageSize) {
      break
    }
    cursor = rows.at(-1)!.entry_key
  }

  return keys.filter((key) => TOPIC_SLUG_PATTERN.test(key)).toSorted()
}
