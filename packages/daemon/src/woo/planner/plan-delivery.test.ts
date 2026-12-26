import { WooPlanCreate } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { memoryFixture } from '../../memory/memory-fixture.test-support.js'
import { BriefingService } from './briefing-service.js'
import { PlanStore } from './plan-store.js'
import { ReminderService } from './reminder-service.js'

it.each(['reminder', 'briefing'] as const)(
  'excludes silent and archived items before scheduling a %s',
  async (kind) => {
    const { database, db } = memoryFixture()
    const store = new PlanStore(db, () => 100)
    const send = vi.fn()
    const runInternal = vi.fn(async () => ({
      messageId: 'turn',
      status: 'done' as const,
      text: 'Digest'
    }))
    const service =
      kind === 'reminder'
        ? new ReminderService(store, send)
        : new BriefingService(store, { runInternal }, send)
    vi.useFakeTimers()
    try {
      db.exec(
        "INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES('one','a','One',1,1)"
      )
      const create = (title: string, fields: object) =>
        store.create(
          WooPlanCreate.parse({ kind, title, operationKey: title, dueAt: 50, ...fields }),
          'owner',
          null
        )
      const silent = create('Quiet', { notifyPolicy: 'silent' })
      const linked = create('Linked', { projectId: 'a', threadId: 'one' })
      db.exec("UPDATE threads SET archived_at=1 WHERE id='one'")
      service.start()
      await service.tick()
      expect(send).not.toHaveBeenCalled()
      expect(runInternal).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(1)
      db.exec("UPDATE threads SET archived_at=NULL WHERE id='one'")
      await vi.advanceTimersByTimeAsync(30000)
      expect(store.get(linked.id).status).toBe('completed')
      expect(store.get(silent.id).revision).toBe(1)
      expect(db.prepare('SELECT plan_id FROM woo_notifications').all()).toEqual([
        { plan_id: linked.id }
      ])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      service.stop()
      vi.useRealTimers()
      database.close()
    }
  }
)
