import { WooPlanCreate } from '@cowoo/shared'
import { it, expect, vi } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { PlanStore } from './plan-store.js'
import { BriefingService } from './briefing-service.js'

it('drops stale briefing output and delivers only once after resuming', async () => {
  const database = new CowooDatabase(':memory:')
  const store = new PlanStore(database.db, () => 10000)
  const item = store.create(
    WooPlanCreate.parse({
      kind: 'briefing',
      title: 'Weekly',
      operationKey: 'week',
      dueAt: 100,
      recurrence: 'weekly'
    }),
    'owner',
    'request'
  )
  const send = vi.fn()
  const service = new BriefingService(
    store,
    { runInternal: async () => ({ messageId: 'turn', status: 'done', text: 'Report' }) },
    send
  )
  try {
    service.start()
    const running = service.tick()
    store.transition({ id: item.id, revision: 1, action: 'pause' })
    await running
    expect(send).not.toHaveBeenCalled()
    store.transition({ id: item.id, revision: 2, action: 'resume' })
    await service.tick()
    await service.tick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(store.get(item.id).dueAt).toBeGreaterThan(store.now())
  } finally {
    service.stop()
    database.close()
  }
})

it('recovers the retry count after restart and sends a fallback once', async () => {
  const database = new CowooDatabase(':memory:')
  let now = 5000
  const store = new PlanStore(database.db, () => now)
  const item = store.create(
    WooPlanCreate.parse({ kind: 'briefing', title: 'Digest', operationKey: 'digest', dueAt: 100 }),
    'owner',
    null
  )
  try {
    for (let n = 0; n < 3; n++) {
      const service = new BriefingService(
        store,
        {
          runInternal: async () => {
            throw new Error('offline')
          }
        },
        vi.fn()
      )
      service.start()
      await service.tick()
      service.stop()
      now += 180000
    }
    expect(store.get(item.id).status).toBe('completed')
    expect(database.db.prepare('SELECT * FROM woo_notifications').all()).toHaveLength(1)
  } finally {
    database.close()
  }
})
