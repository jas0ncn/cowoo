import { WooPlanCreate } from '@cowoo/shared'
import { it, expect } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { PlanStore } from './plan-store.js'
import { todayPlans } from './today-plans.js'

it('surfaces overdue commitments beyond page one and respects snoozes, local midnight and silent tracking', () => {
  const db = new CowooDatabase(':memory:')
  try {
    const now = new Date(2026, 2, 8, 10).getTime()
    const tomorrow = new Date(2026, 2, 9).getTime()
    const store = new PlanStore(db.db, () => now)
    const add = (title: string, fields: object) =>
      store.create(
        WooPlanCreate.parse({ title, kind: 'follow_up', operationKey: title, ...fields }),
        'owner',
        null
      )
    const snoozed = add('later', { dueAt: now - 1 })
    store.transition({ id: snoozed.id, revision: 1, action: 'snooze', until: now + 1000 })
    add('tomorrow', { nextCheckAt: tomorrow })
    add('silent', { notifyPolicy: 'silent', nextCheckAt: now })
    expect(todayPlans(store).items).toEqual([])
    for (let i = 0; i < 55; i++) add('check' + i, { nextCheckAt: now })
    add('late', { dueAt: now - 1, nextCheckAt: tomorrow })
    add('due', { dueAt: tomorrow - 1, nextCheckAt: tomorrow })
    const result = todayPlans(store)
    expect(result.more).toBe(true)
    expect(result.items).toHaveLength(12)
    expect(result.items.slice(0, 2).map((i) => i.title)).toEqual(['late', 'due'])
  } finally {
    db.close()
  }
})

it('keeps automatic checks within the deadline and drops archived projects from every background view', async () => {
  const { createFollowUpsReader } = await import('../follow-ups/follow-up-adapters.js')
  const { briefingPreview } = await import('./briefing-service.js')
  const db = new CowooDatabase(':memory:')
  try {
    db.db.exec(
      "INSERT INTO projects(id,name,repos_json,created_at,updated_at) VALUES ('release','Launch','[]',1,1)"
    )
    const store = new PlanStore(db.db, () => 100)
    const plan = store.create(
      WooPlanCreate.parse({
        title: 'Release',
        projectId: 'release',
        operationKey: 'launch',
        kind: 'follow_up',
        dueAt: 200,
        nextCheckAt: 120
      }),
      'owner',
      null
    )
    const brief = store.create(
      WooPlanCreate.parse({
        title: 'Report',
        operationKey: 'report',
        kind: 'briefing',
        dueAt: 100
      }),
      'owner',
      null
    )
    const updated = store.change(plan.id, 1, 'reviewed', (p) => {
      p.nextCheckAt = 500
      return 'review'
    })
    expect(updated.nextCheckAt).toBe(200)
    const visible = async () => [
      (await createFollowUpsReader(store)()).length,
      store.linkedTo(['release'], 100).length,
      briefingPreview(store, brief).followUps.length,
      todayPlans(store).items.filter((p) => p.kind === 'follow_up').length
    ]
    expect(await visible()).toEqual([1, 1, 1, 1])
    db.db.exec("UPDATE projects SET archived_at=100 WHERE id='release'")
    expect(await visible()).toEqual([0, 0, 0, 0])
  } finally {
    db.close()
  }
})
