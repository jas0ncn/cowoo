import { WooPlanCreate } from '@cowoo/shared'
import { it, expect, vi } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { PlanStore } from './plan-store.js'
import { ReminderService } from './reminder-service.js'
import { nextOccurrence } from './plan-clock.js'

it('coalesces missed runs, sends early and due reminders once and preserves the calendar anchor', () => {
  const database = new CowooDatabase(':memory:')
  try {
    let now = Date.parse('2026-01-31T08:50Z')
    const store = new PlanStore(database.db, () => now)
    const item = store.create(
      WooPlanCreate.parse({
        title: 'Demo',
        operationKey: 'meeting',
        kind: 'reminder',
        timeZone: 'UTC',
        dueAt: now + 600000,
        advanceMinutes: 10,
        recurrence: 'monthly'
      }),
      'owner',
      null
    )
    const service = new ReminderService(store, vi.fn())
    service.tick()
    service.tick()
    expect(store.get(item.id).revision).toBe(2)
    now += 600000
    service.tick()
    expect(store.get(item.id).dueAt).toBe(Date.parse('2026-02-28T09:00Z'))
    now = Date.parse('2026-09-05T08:00Z')
    new ReminderService(store, vi.fn()).tick()
    expect(store.get(item.id).dueAt).toBe(Date.parse('2026-09-30T09:00Z'))
    expect(database.db.prepare('SELECT * FROM woo_notifications').all()).toHaveLength(3)
    expect(
      nextOccurrence(
        {
          ...item,
          timeZone: 'America/New_York',
          recurrence: 'daily',
          anchorAt: Date.parse('2026-03-07T07:30Z')
        },
        Date.parse('2026-03-07T08:00Z')
      )
    ).toBe(Date.parse('2026-03-08T07:30Z'))
  } finally {
    database.close()
  }
})

it('snoozes a delivered one-off without reactivating cancelled or manually closed alerts', () => {
  const database = new CowooDatabase(':memory:')
  try {
    let now = 100
    const store = new PlanStore(database.db, () => now)
    const item = store.create(
      WooPlanCreate.parse({ kind: 'reminder', operationKey: 'test', title: 'Meeting', dueAt: 100 }),
      'owner',
      null
    )
    const service = new ReminderService(store, vi.fn())
    service.tick()
    store.transition({ id: item.id, revision: 2, action: 'snooze', until: 200 })
    service.tick()
    expect(store.get(item.id).status).toBe('active')
    now = 200
    service.tick()
    expect(store.get(item.id).status).toBe('completed')
    expect(database.db.prepare('SELECT * FROM woo_notifications').all()).toHaveLength(2)
  } finally {
    database.close()
  }
})

it.each(['cancel', 'complete'] as const)('rejects snoozing after manual %s', (action) => {
  const database = new CowooDatabase(':memory:')
  try {
    const store = new PlanStore(database.db, () => 100)
    const item = store.create(
      WooPlanCreate.parse({ kind: 'reminder', operationKey: 'test', title: 'Meeting', dueAt: 150 }),
      'owner',
      null
    )
    store.transition({ id: item.id, revision: item.revision, action })
    expect(() =>
      store.transition({ id: item.id, revision: item.revision + 1, action: 'snooze', until: 200 })
    ).toThrow('already closed')
  } finally {
    database.close()
  }
})

it('delivers a deferred occurrence at its displayed time without shifting the daily anchor', () => {
  const database = new CowooDatabase(':memory:')
  try {
    let now = Date.parse('2026-12-21T01:30Z')
    const store = new PlanStore(database.db, () => now)
    const item = store.create(
      WooPlanCreate.parse({
        kind: 'reminder',
        operationKey: 'venue',
        title: 'Confirm venue',
        description: 'Confirm venue',
        timeZone: 'Asia/Shanghai',
        dueAt: now,
        recurrence: 'daily'
      }),
      'owner',
      null
    )
    const service = new ReminderService(store, vi.fn())
    store.transition({
      id: item.id,
      revision: item.revision,
      action: 'snooze',
      until: now + 1800000
    })
    service.tick()
    expect(database.db.prepare('SELECT * FROM woo_notifications').all()).toHaveLength(0)
    now += 1800000
    service.tick()
    const row = database.db
      .prepare('SELECT content FROM messages JOIN woo_notifications ON messages.id=message_id')
      .get()
    expect(row?.content).toBe('🔔 Confirm venue\n\n2026-12-21 10:00 GMT+8')
    expect(store.get(item.id).dueAt).toBe(Date.parse('2026-12-22T01:30Z'))
  } finally {
    database.close()
  }
})
