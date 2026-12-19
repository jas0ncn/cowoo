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
