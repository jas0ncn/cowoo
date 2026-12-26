import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { migrateWooWork } from '../../db/migrate-woo-work.js'

import { PlanStore } from '../planner/plan-store.js'
import { WooPlanCreate } from '@cowoo/shared'
import {
  retainScheduledChecks,
  createFollowUpsReader,
  createWorkChangeReader,
  readUpperBound
} from './follow-up-adapters.js'
import { FollowUpPatrol, type PatrolReviewInput } from './follow-up-patrol.js'
import { InMemoryFollowUpStateStorage } from './follow-up-state.js'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('patrol over real woo services (isolated data)', () => {
  it('reads real sequence changes and scheduled items, advancing the checkpoint only on success', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-patrol-'))
    dirs.push(root)
    const database = new CowooDatabase(':memory:')
    const { db } = database
    migrateWooWork(db) // not yet registered in post-core migrations
    const now = Date.now()
    db.prepare(
      "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p1','Demo','[]','local',?,?)"
    ).run(now, now)
    db.prepare(
      "INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at) VALUES ('t1','p1','Feature','local','[]','idle',?,?)"
    ).run(now, now)
    const addMessage = (id: string): void => {
      db.prepare(
        "INSERT INTO messages (id, thread_id, sender_type, content, created_at) VALUES (?, 't1', 'user', 'decision changed', ?)"
      ).run(id, now)
    }
    addMessage('m1')

    const store = new PlanStore(db)
    const item = store.create(
      WooPlanCreate.parse({
        kind: 'follow_up',
        title: 'X',
        operationKey: 'x',
        nextCheckAt: Date.parse('2026-03-02T09:00Z')
      }),
      'owner',
      null
    )
    const reviews: PatrolReviewInput[] = []
    let fail = true
    const clock = { t: Date.parse('2026-03-02T10:00:00Z') }
    const patrol = new FollowUpPatrol({
      storage: new InMemoryFollowUpStateStorage(),
      settings: async () => ({ enabled: true, schedule: '0 9 * * *' }),
      readFollowUps: createFollowUpsReader(store),
      upperBound: readUpperBound(db),
      changes: createWorkChangeReader(db),
      reviewer: {
        async review(input) {
          if (fail) throw new Error('turn did not complete')
          reviews.push(input)
          return { summary: 'done' }
        }
      },
      now: () => clock.t
    })

    const failed = await patrol.tick()
    expect(failed?.outcome).toBe('failed')
    addMessage('m2') // arrives after the range was frozen
    fail = false
    clock.t += 6 * 60_000
    const ok = await patrol.tick()
    expect(ok?.outcome).toBe('completed')
    expect(reviews[0]!.changes.map((c) => c.ref)).toEqual(['m1'])
    expect(reviews[0]!.dueItems.map((i) => i.id)).toEqual([item.id])
    expect((await patrol.status()).checkedThrough).toBe(ok!.range.through)

    clock.t = Date.parse('2026-03-03T09:01:00Z')
    await patrol.tick()
    expect(reviews[1]!.changes.map((c) => c.ref)).toEqual(['m2'])
    database.close()
  })
})

it('keeps checks beyond the first hundred reachable and retires obsolete receipts', async () => {
  const database = new CowooDatabase(':memory:')
  try {
    const store = new PlanStore(database.db, () => 100)
    const items = Array.from({ length: 101 }, (_, i) =>
      store.create(
        WooPlanCreate.parse({
          kind: 'follow_up',
          title: 'Task ' + i,
          operationKey: 'item-' + i,
          nextCheckAt: 200 + i
        }),
        'owner',
        null
      )
    )
    const read = createFollowUpsReader(store)
    const first = await read()
    expect(first).toHaveLength(100)
    const waiting = Object.fromEntries(first.map((i) => [i.id, 900]))
    expect((await read({}, waiting))[0]?.id).toBe(items[100]!.id)
    const handled = Object.fromEntries(first.map((i) => [i.dueKey, 400]))
    expect((await read(handled)).map((i) => i.id)).toEqual([items[100]!.id])
    const changed = items[0]!
    store.edit({ id: changed.id, revision: changed.revision, changes: { nextCheckAt: 500 } })
    const retained = retainScheduledChecks(store, handled)
    expect(Object.keys(retained)).toHaveLength(99)
    expect((await read(retained)).map((i) => i.id)).toEqual([items[100]!.id, changed.id])
  } finally {
    database.close()
  }
})

it('keeps an edit at the same wake time visible after an older patrol finishes', async () => {
  const database = new CowooDatabase(':memory:')
  try {
    const store = new PlanStore(database.db, () => 100)
    const item = store.create(
      WooPlanCreate.parse({
        kind: 'follow_up',
        title: 'Test',
        operationKey: 'same-time',
        nextCheckAt: 100
      }),
      'owner',
      null
    )
    const read = createFollowUpsReader(store)
    const [snapshot] = await read()
    store.edit({ id: item.id, revision: 1, changes: { description: 'New acceptance criteria' } })
    const receipts = { [snapshot!.dueKey]: 101 }
    expect(retainScheduledChecks(store, receipts)).toEqual({})
    expect(await read(receipts)).toMatchObject([{ id: item.id, revision: 2, dueAt: 100 }])
  } finally {
    database.close()
  }
})
