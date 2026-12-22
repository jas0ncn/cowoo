import type { DatabaseSync } from 'node:sqlite'
import type { AgentMemoryStore, MemoryAgent } from '../agents/agent-memory-store.js'
import { WOO_AGENT_ID } from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import { ownerVisibilitySql } from '../memory/memory-reader.js'
import type { CandidateObservations } from './candidate-observations.js'
import { sensitiveFact, temporary, unsafeMemory } from './learning-evidence.js'

export function lookBackChoice(db: DatabaseSync) {
  const value = db
    .prepare('SELECT is_woo_look_back FROM woo_preferences WHERE id=1')
    .get()?.is_woo_look_back
  return value == null ? null : value === 1
}

const preference =
  /\b(?:user|owner) (?:prefers|usually|always|likes|wants)\b|\u7528\u6237(?:\u504f\u597d|\u559c\u6b22|\u4e60\u60ef|\u5e0c\u671b)|\u7528\u6236(?:\u504f\u597d|\u559c\u6b61|\u7fd2\u6163)/iu

// Retain references only. Normal owner recall rechecks grants, expiry and revision every turn.
function discover(db: DatabaseSync, observations: CandidateObservations, relevant: Set<string>) {
  const sources = db
    .prepare(`SELECT m.id,m.revision,m.owner_id,m.entry_key,json_extract(m.data,'$.kind') kind,
 json_extract(m.data,'$.content') content FROM memories m
 WHERE m.owner_type='agent' AND ${ownerVisibilitySql} AND (m.expires_at IS NULL OR m.expires_at>?)
 AND length(m.data)<=4096 ORDER BY m.updated_at DESC LIMIT 256`)
    .all(Date.now())
  const refs = []

  for (const row of sources) {
    const content = String(row.content)
    if (
      content.length > 600 ||
      unsafeMemory(content) ||
      sensitiveFact(content) ||
      temporary(content)
    )
      continue
    if (
      row.entry_key === 'owner-preferences' ||
      row.kind === 'preference' ||
      row.kind === 'constraint'
    )
      relevant.add(String(row.owner_id))
    else if (preference.test(content)) {
      relevant.add(String(row.owner_id))
      refs.push(row)
    }
  }
  if (relevant.size) {
    const threads = db
      .prepare(`SELECT t.id,t.project_id FROM threads t JOIN projects p ON p.id=t.project_id
 WHERE t.hidden=0 AND t.direct_agent_id IS NULL AND t.archived_at IS NULL AND t.status<>'archived'
 AND p.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM connector_native_sessions n WHERE n.thread_id=t.id)
 ORDER BY t.updated_at DESC LIMIT 96`)
      .all()
    const recent = db.prepare(`SELECT id,target_agent_id,sender_agent_id,sender_type FROM messages
 WHERE thread_id=? AND status='done' AND turn_anchor=0 AND sender_type IN ('agent','user')
 ORDER BY created_at DESC LIMIT 32`)
    const changes = []
    for (const thread of threads) {
      const rows = recent.all(thread.id!)
      if (!rows.some((m) => relevant.has(String(m.sender_agent_id ?? m.target_agent_id)))) continue
      for (const m of rows.filter((row) => row.sender_type === 'user').slice(0, 6)) {
        const ref = String(m.id)
        changes.push({
          ref,
          projectId: String(thread.project_id),
          detail: { kind: 'message', messageId: ref, senderType: 'user' }
        })
      }
      if (changes.length >= 114) break
    }
    if (changes.length) observations.review(changes)
  }
  return refs
}

type Roles = Pick<AgentMemoryStore, 'readIdentity'>

async function definedAgents(db: DatabaseSync, roles?: Roles) {
  const agents = db
    .prepare(`SELECT id,scope,project_id AS projectId,scope_summary FROM agents a WHERE archived_at IS NULL AND id<>?
 AND (project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=a.project_id AND p.archived_at IS NULL))
 ORDER BY updated_at DESC LIMIT 512`)
    .all(WOO_AGENT_ID) as unknown as (MemoryAgent & { scope_summary: string })[]
  const ids = new Set<string>()
  for (let offset = 0; offset < agents.length; offset += 8) {
    await Promise.all(
      agents.slice(offset, offset + 8).map(async (agent) => {
        const summary =
          agent.scope_summary.trim() ||
          ((await roles?.readIdentity(agent).catch(() => '')) ?? '').trim()
        if (summary && !unsafeMemory(summary) && !sensitiveFact(summary)) ids.add(agent.id)
      })
    )
  }
  return ids
}

export async function initializeWoo(
  db: DatabaseSync,
  observations: CandidateObservations,
  enabled: boolean,
  roles?: Roles
) {
  const existing = lookBackChoice(db)
  if (existing !== null) return existing
  // Observation writes are idempotent by message ID, including retries after interruption.
  const agents = enabled ? await definedAgents(db, roles) : new Set<string>()
  const concurrent = lookBackChoice(db)
  if (concurrent !== null) return concurrent
  const refs = enabled ? discover(db, observations, agents) : []
  return withTransaction(db, () => {
    const updated = db
      .prepare(
        'UPDATE woo_preferences SET is_woo_look_back=? WHERE id=1 AND is_woo_look_back IS NULL'
      )
      .run(Number(enabled))
    if (updated.changes) {
      const save = db.prepare('INSERT INTO woo_look_back_sources VALUES (?,?)')
      for (const source of refs) save.run(source.id!, source.revision!)
    }
    return lookBackChoice(db)
  })
}
