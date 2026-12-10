import { buildAgentPairKey } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { buildHandoffPrompt } from './handoff-prompt.js'
import { dequeueNextHandoff, listThreadHandoffs, setHandoffStatus } from './handoff-dispatcher.js'

function seedThread(db: CowooDatabase): void {
  const now = 1_000_000
  db.db
    .prepare(
      "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p1', 'demo', '[]', 'local', ?, ?)"
    )
    .run(now, now)
  db.db
    .prepare(
      "INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at) VALUES ('t1', 'p1', 'General', 'local', '[]', 'idle', ?, ?)"
    )
    .run(now, now)
  db.db
    .prepare(
      "INSERT INTO messages (id, thread_id, sender_type, content, created_at) VALUES ('m0', 't1', 'user', 'start', ?)"
    )
    .run(now)
}

function insertHandoff(
  db: CowooDatabase,
  id: string,
  from: string,
  to: string,
  status: 'queued' | 'dispatched',
  createdAt: number
): void {
  db.db
    .prepare(
      `INSERT INTO handoff_events
        (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
       VALUES (?, 't1', 'm0', ?, ?, ?, 'Task', 'Details', '["frontend/src/App.tsx"]', ?, ?)`
    )
    .run(id, from, to, buildAgentPairKey(from, to), status, createdAt)
}

describe('handoff-dispatcher', () => {
  it('dispatches queued handoffs automatically when under the rate limit', () => {
    const db = new CowooDatabase(':memory:')
    try {
      seedThread(db)
      insertHandoff(db, 'h1', 'fe', 'be', 'queued', 1_001_000)

      const decision = dequeueNextHandoff(db.db, {
        threadId: 't1',
        nowMs: 1_002_000
      })

      expect(decision.action).toBe('dispatch')
      if (decision.action === 'dispatch') {
        expect(decision.handoff.status).toBe('dispatched')
        const prompt = buildHandoffPrompt('FE', decision.handoff)
        expect(prompt).toContain('"FE"')
        expect(prompt).toContain('frontend/src/App.tsx')
      }
      expect(listThreadHandoffs(db.db, 't1')[0]?.status).toBe('dispatched')
    } finally {
      db.close()
    }
  })

  it('trips sliding-window guard at 4 consecutive handoffs within 1m and allows cancel/resume', () => {
    const db = new CowooDatabase(':memory:')
    try {
      seedThread(db)
      insertHandoff(db, 'h1', 'fe', 'be', 'dispatched', 1_001_000)
      insertHandoff(db, 'h2', 'be', 'fe', 'dispatched', 1_002_000)
      insertHandoff(db, 'h3', 'fe', 'be', 'dispatched', 1_003_000)
      insertHandoff(db, 'h4', 'be', 'fe', 'dispatched', 1_004_000)
      insertHandoff(db, 'h5', 'fe', 'be', 'queued', 1_005_000)

      const decision = dequeueNextHandoff(db.db, {
        threadId: 't1',
        nowMs: 1_006_000
      })

      expect(decision.action).toBe('pause')
      if (decision.action === 'pause') {
        expect(decision.handoff.id).toBe('h5')
        expect(decision.handoff.status).toBe('pending_confirm')
        expect(decision.guardReason).toContain('4/4')
      }

      const cancelled = setHandoffStatus(db.db, 'h5', 'cancelled')
      expect(cancelled?.status).toBe('cancelled')
    } finally {
      db.close()
    }
  })
})
