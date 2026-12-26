import { expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { publishPatrolUpdate } from './woo-owner-messages.js'
import { type DaemonWsEvent } from '@cowoo/shared'

it('delivers every patrol message but limits alerts overnight and during bursts', () => {
  const database = new CowooDatabase(':memory:')
  const events: DaemonWsEvent[] = []
  vi.useFakeTimers()
  try {
    for (const [id, hour] of [
      ['night', 7],
      ['morning', 8],
      ['morning', 8],
      ['second', 8],
      ['later', 9],
      ['late', 22]
    ] as const) {
      vi.setSystemTime(new Date(2026, 1, 1, hour))
      publishPatrolUpdate(database.db, id, id, (e) => events.push(e))
    }
    expect(
      events.filter((e) => e.kind === 'message_updated').map((e) => [e.message.content, !!e.quiet])
    ).toEqual([
      ['night', true],
      ['morning', false],
      ['second', true],
      ['later', false],
      ['late', true]
    ])
  } finally {
    vi.useRealTimers()
    database.close()
  }
})

it('shares a durable interruption budget across lead reports and twenty patrol events', async () => {
  const { broadcastWooUpdate } = await import('./woo-attention.js')
  const { storeWooPatrolUpdate } = await import('./woo-owner-messages.js')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'woo-attention-'))
  const file = join(dir, 'cowoo.db')
  let database = new CowooDatabase(file)
  const alerts: string[] = []
  const send = (event: DaemonWsEvent) => {
    if (event.kind === 'message_updated' && !event.quiet) alerts.push(event.message.id)
  }
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date(2026, 1, 1, 10))
    publishPatrolUpdate(database.db, 'quiet', 'quiet', send, 'quiet')
    broadcastWooUpdate(database.db, storeWooPatrolUpdate(database.db, 'lead', 'lead'), send)
    database.close()
    database = new CowooDatabase(file)
    for (let i = 0; i < 20; i++) publishPatrolUpdate(database.db, 'event' + i, 'update', send)
    vi.setSystemTime(new Date(2026, 1, 1, 10, 30))
    publishPatrolUpdate(database.db, 'balanced', 'update', send)
    publishPatrolUpdate(database.db, 'active', 'update', send, 'active')
    expect(alerts).toEqual(['lead', 'active'])
  } finally {
    vi.useRealTimers()
    database.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
