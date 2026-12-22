import type { DatabaseSync } from 'node:sqlite'
import { WOO_AGENT_ID } from '@cowoo/shared'
import type { AgentMemoryStore, MemoryAgent } from '../agents/agent-memory-store.js'
import { MemoryError, localOwner, ownerVisibilitySql } from '../memory/memory-reader.js'
import { subjectHash } from '../memory/memory-suppression.js'
import { ownerMessage, sensitiveFact, temporary, unsafeMemory } from './learning-evidence.js'
import { checkLegacyCutoff } from './import-legacy-memories.js'

export type Roles = Pick<AgentMemoryStore, 'readIdentity'>
export const safeText = (text: string) =>
  !!text.trim() && !unsafeMemory(text) && !sensitiveFact(text)
const visibleThread = `t.hidden=0 AND t.direct_agent_id IS NULL AND t.archived_at IS NULL AND t.status<>'archived'
 AND p.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM connector_native_sessions n WHERE n.thread_id=t.id)`

export async function inventory(db: DatabaseSync, roles: Roles, signal: AbortSignal) {
  const agents = db
    .prepare(`SELECT a.id,a.scope,a.project_id AS projectId,a.scope_summary,a.name,p.name AS project
 FROM agents a LEFT JOIN projects p ON p.id=a.project_id WHERE a.archived_at IS NULL AND a.id<>?
 AND (a.project_id IS NULL OR p.archived_at IS NULL) ORDER BY a.updated_at DESC LIMIT 48`)
    .all(WOO_AGENT_ID) as unknown as (MemoryAgent & {
    name: string
    project: string | null
    scope_summary: string
  })[]
  const people = []
  for (let i = 0; i < agents.length; i += 6) {
    signal.throwIfAborted()
    const group = await Promise.all(
      agents.slice(i, i + 6).map(async (agent) => {
        const text = agent.scope_summary.trim() || (await roles.readIdentity(agent)).trim()
        if (!safeText(text) || !safeText(agent.name) || (agent.project && !safeText(agent.project)))
          return
        return {
          name: agent.name.slice(0, 60),
          project: agent.project?.slice(0, 80),
          role: text.slice(0, 220)
        }
      })
    )
    people.push(...group.filter(Boolean))
  }
  signal.throwIfAborted()
  const notes = db
    .prepare(`SELECT m.id,m.revision,json_extract(m.data,'$.content') content
 FROM memories m WHERE m.owner_type='agent' AND ${ownerVisibilitySql}
 AND (m.expires_at IS NULL OR m.expires_at>?) AND length(m.data)<=4096
 ORDER BY m.updated_at DESC LIMIT 256`)
    .all(Date.now())
    .filter((row) => {
      const text = String(row.content)
      return text.length <= 400 && safeText(text) && !temporary(text)
    })
    .slice(0, 24)
  const threads = db
    .prepare(`SELECT t.id,t.title,p.name project FROM threads t JOIN projects p ON p.id=t.project_id
 WHERE ${visibleThread} AND EXISTS(SELECT 1 FROM messages m WHERE m.thread_id=t.id AND m.sender_type='user'
 AND m.status='done' AND m.turn_anchor=0) ORDER BY t.updated_at DESC LIMIT 48`)
    .all()
    .filter((row) => safeText(String(row.project)) && safeText(String(row.title) || 'Untitled'))
  return { people, notes, threads }
}

export function evidenceFor(db: DatabaseSync, threadId: string) {
  // Never let a model paraphrase material predating a personal forget or dismissal.
  const cutoff = db
    .prepare('SELECT MAX(cutoff) AS at FROM memory_tombstones WHERE subject_hash=?')
    .get(subjectHash(localOwner))?.at
  const rows = db
    .prepare(`SELECT m.id,a.name AS recipient FROM messages m LEFT JOIN agents a ON a.id=m.target_agent_id JOIN threads t ON t.id=m.thread_id JOIN projects p ON p.id=t.project_id
 WHERE t.id=? AND ${visibleThread} AND m.sender_type='user' AND m.turn_anchor=0 AND m.status='done'
 AND m.created_at>? AND length(m.content)<=600 ORDER BY m.created_at DESC LIMIT 10`)
    .all(threadId, cutoff ?? -1)
  return rows
    .flatMap((row) => {
      try {
        const item = ownerMessage(db, String(row.id))
        let text = item.text
        if (row.recipient) {
          const name = '@' + row.recipient
          for (const prefix of [
            name,
            '<mention>' + name + '</mention>',
            '<mention>' + name + '<mention>'
          ]) {
            if (
              text.startsWith(prefix) &&
              (prefix !== name || /\s/u.test(text.slice(name.length, name.length + 1)))
            ) {
              text = text.slice(prefix.length).trim()
              break
            }
          }
        }
        if (!safeText(text) || temporary(text)) return []
        checkLegacyCutoff(db, text, item.evidence.at)
        return [{ ...item, text }]
      } catch (e) {
        if (e instanceof MemoryError && e.status === 'forbidden') return []
        throw e
      }
    })
    .slice(0, 5)
}
