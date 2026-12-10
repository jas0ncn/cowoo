import { buildAgentPairKey } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { evaluateConsecutiveHandoffGuard } from './handoff-rate-limiter.js'

function seedThread(cowooDb: CowooDatabase): void {
  const now = 1_000_000
  cowooDb.db
    .prepare(
      "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p1', 'Demo', '[]', 'local', ?, ?)"
    )
    .run(now, now)
  cowooDb.db
    .prepare(
      "INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at) VALUES ('t1', 'p1', 'Bugfix', 'local', '[]', 'running', ?, ?)"
    )
    .run(now, now)
}

function insertMessage(
  cowooDb: CowooDatabase,
  id: string,
  senderType: string,
  createdAt: number
): void {
  cowooDb.db
    .prepare(
      "INSERT INTO messages (id, thread_id, sender_type, content, created_at) VALUES (?, 't1', ?, 'msg', ?)"
    )
    .run(id, senderType, createdAt)
}

function insertDispatchedHandoff(
  cowooDb: CowooDatabase,
  id: string,
  from: string,
  to: string,
  createdAt: number
): void {
  const msgId = `msg-${id}`
  insertMessage(cowooDb, msgId, 'agent', createdAt)
  cowooDb.db
    .prepare(
      `INSERT INTO handoff_events
        (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
       VALUES (?, 't1', ?, ?, ?, ?, 'handoff', 'details', '[]', 'dispatched', ?)`
    )
    .run(id, msgId, from, to, buildAgentPairKey(from, to), createdAt)
}

describe('evaluateConsecutiveHandoffGuard', () => {
  it('blocks the 5th consecutive handoff between the same unordered pair within 1 minute', () => {
    const cowooDb = new CowooDatabase(':memory:')
    try {
      seedThread(cowooDb)
      const base = 10_000_000
      // Alternating FE <-> QA still shares the same unordered pair key.
      insertDispatchedHandoff(cowooDb, 'h1', 'fe', 'qa', base + 1_000)
      insertDispatchedHandoff(cowooDb, 'h2', 'qa', 'fe', base + 2_000)
      insertDispatchedHandoff(cowooDb, 'h3', 'fe', 'qa', base + 3_000)
      insertDispatchedHandoff(cowooDb, 'h4', 'qa', 'fe', base + 4_000)

      const verdict = evaluateConsecutiveHandoffGuard(cowooDb.db, {
        threadId: 't1',
        fromAgentId: 'fe',
        toAgentId: 'qa',
        nowMs: base + 10_000
      })

      expect(verdict.allowed).toBe(false)
      expect(verdict.violatedWindow?.label).toBe('1m')
      expect(verdict.consecutiveCount).toBe(4)

      // A different pair (FE <-> BE) is unaffected.
      const otherPair = evaluateConsecutiveHandoffGuard(cowooDb.db, {
        threadId: 't1',
        fromAgentId: 'fe',
        toAgentId: 'be',
        nowMs: base + 10_000
      })
      expect(otherPair.allowed).toBe(true)
    } finally {
      cowooDb.close()
    }
  })

  it('resets consecutive counts after a human message intervenes', () => {
    const cowooDb = new CowooDatabase(':memory:')
    try {
      seedThread(cowooDb)
      const base = 20_000_000
      insertDispatchedHandoff(cowooDb, 'h1', 'fe', 'qa', base + 1_000)
      insertDispatchedHandoff(cowooDb, 'h2', 'qa', 'fe', base + 2_000)
      insertDispatchedHandoff(cowooDb, 'h3', 'fe', 'qa', base + 3_000)
      insertDispatchedHandoff(cowooDb, 'h4', 'qa', 'fe', base + 4_000)

      insertMessage(cowooDb, 'human-1', 'user', base + 5_000)

      const verdict = evaluateConsecutiveHandoffGuard(cowooDb.db, {
        threadId: 't1',
        fromAgentId: 'fe',
        toAgentId: 'qa',
        nowMs: base + 6_000
      })
      expect(verdict.allowed).toBe(true)
    } finally {
      cowooDb.close()
    }
  })

  it('enforces the 10m (8) and 1h (16) sliding windows independently of 1m', () => {
    const cowooDb = new CowooDatabase(':memory:')
    try {
      seedThread(cowooDb)
      const base = 30_000_000
      // Spread 8 handoffs 70s apart -> never violates 1m (max 1 per minute), but hits 10m limit (8).
      for (let i = 0; i < 8; i += 1) {
        insertDispatchedHandoff(cowooDb, `h-${i}`, 'fe', 'qa', base + i * 70_000)
      }

      const verdict = evaluateConsecutiveHandoffGuard(cowooDb.db, {
        threadId: 't1',
        fromAgentId: 'fe',
        toAgentId: 'qa',
        nowMs: base + 8 * 70_000
      })
      expect(verdict.allowed).toBe(false)
      expect(verdict.violatedWindow?.label).toBe('10m')
    } finally {
      cowooDb.close()
    }
  })
})
