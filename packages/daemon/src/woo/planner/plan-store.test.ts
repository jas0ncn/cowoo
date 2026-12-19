import { WooPlanCreate, WooPlanPatch } from '@cowoo/shared'
import { it, expect } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { PlanStore } from './plan-store.js'

it('keeps one identity and an atomic history across retries, edits and cancellation', () => {
  const database = new CowooDatabase(':memory:')
  try {
    const store = new PlanStore(database.db, () => 100)
    const input = WooPlanCreate.parse({
      kind: 'follow_up',
      title: 'Release',
      operationKey: 'release',
      priority: 'high'
    })
    const item = store.create(input, 'owner', 'request')
    expect(store.create(input, 'owner', 'request')).toEqual(item)
    expect(() => store.create({ ...input, title: 'Other' }, 'owner', 'request')).toThrow(/key/)
    const edited = store.edit(
      WooPlanPatch.parse({ id: item.id, revision: 1, changes: { title: 'New' } })
    )
    expect(edited).toMatchObject({ priority: 'high', title: 'New' })
    expect(() => store.transition({ id: item.id, revision: 1, action: 'pause' })).toThrow(
      /conflict/
    )
    store.transition({ id: item.id, revision: 2, action: 'cancel' })
    expect(() => store.edit({ id: item.id, revision: 3, changes: { title: 'Stale' } })).toThrow(
      /closed/
    )
    expect(store.list()).toEqual([])
    expect(store.history(item.id).map((e) => e.action)).toEqual(['cancel', 'updated', 'created'])
    expect(() => store.create({ ...input, threadId: 'hidden' }, 'owner', 'other')).toThrow()
  } finally {
    database.close()
  }
})

it('binds commands to the requested item kind and revision', async () => {
  const { runPlanAction } = await import('./plan-actions.js')
  const db = new CowooDatabase(':memory:')
  try {
    const store = new PlanStore(db.db, () => 100)
    const action = (verb: import('@cowoo/shared').WooPlanVerb, args: object) =>
      runPlanAction(store, 'reminder', verb, args, 'request')
    action('create', { title: 'Review', dueAt: 500, operationKey: 'a' })
    const item = store.list()[0]!
    expect(() =>
      runPlanAction(store, 'follow_up', 'cancel', { id: item.id, revision: 1 }, 'request')
    ).toThrow()
    expect(action('snooze', { id: item.id, revision: 1, until: 900 })).toMatchObject({
      snoozedUntil: 900
    })
    expect(() => action('cancel', { id: item.id, revision: 1 })).toThrow()
  } finally {
    db.close()
  }
})
