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
