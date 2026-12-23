import { describe, expect, it } from 'vitest'

import { FollowUpPatrol, type PatrolReviewer, type WorkChange } from './follow-up-patrol.js'
import { InMemoryFollowUpStateStorage } from './follow-up-state.js'

const local = (y: number, mo: number, d: number, h = 0, mi = 0): number =>
  new Date(y, mo - 1, d, h, mi).getTime()

function setup(
  opts: {
    active?: boolean
    due?: number
    changes?: () => WorkChange[]
    failReads?: { n: number }
  } = {}
) {
  const clock = { t: local(2026, 3, 2, 10) }
  const storage = new InMemoryFollowUpStateStorage()
  const reviews: string[][] = []
  const sent: string[] = []
  const received: string[][] = []
  const reviewer: PatrolReviewer = {
    async review(input) {
      received.push(input.reports.map((r) => r.id))
      reviews.push(input.dueItems.map((i) => i.id))
      for (const i of input.dueItems)
        if (await input.claimAction(`nudge:${i.dueKey}`)) sent.push(i.id)
      return { summary: 'ok' }
    }
  }
  const reads = { pages: 0 }
  const seq = { n: 5 }
  const patrol = new FollowUpPatrol({
    storage,
    settings: async () => ({
      enabled: true,
      initiative: opts.active ? 'active' : 'balanced',
      schedule: '0 9 * * *'
    }),
    readFollowUps: async () =>
      opts.due ? [{ id: 'x', title: 'X', dueAt: opts.due, dueKey: 'x/' + opts.due }] : [],
    upperBound: () => seq.n,
    changes: {
      async readPage(range) {
        reads.pages++
        if (opts.failReads && opts.failReads.n > 0) {
          opts.failReads.n--
          throw new Error('read down')
        }
        return { changes: opts.changes?.() ?? [], nextAfter: range.through, done: true }
      }
    },
    reviewer,
    now: () => clock.t
  })
  return { clock, patrol, reviewer, reviews, received, sent, storage, reads, seq }
}

describe('FollowUpPatrol', () => {
  it('coalesces new work in active mode without polling an idle model', async () => {
    const t = setup({ active: true, changes: () => [{ ref: 'event', projectId: 'p' }] })
    await t.patrol.tick()
    t.clock.t += 29 * 60000
    expect(await t.patrol.tick()).toBeNull()
    t.clock.t += 60000
    await t.patrol.tick()
    t.clock.t += 3600000
    expect(await t.patrol.tick()).toBeNull()
    expect(t.reviews).toHaveLength(1)
    t.seq.n++
    await t.patrol.tick()
    expect(t.reviews).toHaveLength(2)
  })
  it('ends without reviewing when nothing changed and nothing is due', async () => {
    const t = setup()
    await t.patrol.tick() // initializes
    t.clock.t = local(2026, 3, 3, 9, 1)
    const rec = await t.patrol.tick()
    expect(rec?.outcome).toBe('skipped_no_work')
    expect(t.reviews).toHaveLength(0)
    expect((await t.patrol.status()).checkedThrough).toBe(5)
    expect(await t.patrol.tick()).toBeNull()
  })

  it('merges missed slots after sleep into one catch-up run', async () => {
    const t = setup({ changes: () => [{ ref: 'm1', projectId: 'p' }] })
    await t.patrol.tick()
    t.clock.t = local(2026, 3, 9, 12) // a week asleep
    await t.patrol.tick()
    expect(t.reviews).toHaveLength(1)
    expect(await t.patrol.tick()).toBeNull()
  })

  it('reminds a due item once and not before its reply deadline', async () => {
    const due = Date.parse('2026-03-02T16:00:00+08:00')
    const t = setup({ due })
    await t.patrol.tick()
    expect(await t.patrol.nextWakeAt()).toBeLessThanOrEqual(due)
    t.clock.t = due + 1000
    await t.patrol.tick()
    await t.patrol.tick()
    expect(t.sent).toEqual(['x'])
    expect(t.reviews.filter((r) => r.length)).toHaveLength(1)
  })

  it('does not renudge before a reply deadline, then nudges again after it', async () => {
    const due = local(2026, 3, 2, 11)
    const t = setup({ due })
    const sent: string[] = []
    ;(t.patrol as unknown as { deps: { reviewer: PatrolReviewer } }).deps.reviewer.review = async (
      i
    ) => {
      for (const d of i.dueItems) sent.push(d.id)
      await i.setReplyDeadline('x', t.clock.t + 3_600_000)
      return { summary: 'asked' }
    }
    await t.patrol.tick()
    t.clock.t = local(2026, 3, 2, 11, 5)
    await t.patrol.tick()
    t.clock.t = local(2026, 3, 2, 11, 30)
    await t.patrol.tick()
    expect(sent).toEqual(['x'])
    t.clock.t = local(2026, 3, 2, 12, 10)
    await t.patrol.tick()
    expect(sent).toEqual(['x', 'x'])
  })

  it('waits a full backoff after a slow engine failure, even with a queued heartbeat', async () => {
    const t = setup({ due: 1 })
    let calls = 0
    t.reviewer.review = async () => {
      calls++
      t.clock.t += 12 * 60_000
      throw new Error('Engine timed out')
    }
    const [first, heartbeat] = await Promise.all([t.patrol.tick(), t.patrol.tick()])
    expect(first?.outcome).toBe('failed')
    expect(heartbeat).toBeNull()
    expect(calls).toBe(1)
    expect(await t.patrol.nextWakeAt()).toBe(t.clock.t + 5 * 60_000)
  })

  it('retries failures with the same frozen range and backoff, without losing changes', async () => {
    const failReads = { n: 1 }
    const t = setup({ changes: () => [{ ref: 'm', projectId: 'p' }], failReads })
    await t.patrol.tick()
    t.clock.t = local(2026, 3, 3, 9, 1)
    const failed = await t.patrol.tick()
    expect(failed?.outcome).toBe('failed')
    expect(await t.patrol.tick()).toBeNull() // backoff
    t.clock.t += 6 * 60_000
    const ok = await t.patrol.tick()
    expect(ok?.outcome).toBe('completed')
    expect(ok?.range).toEqual(failed?.range)
    expect(ok?.range.through).toBe(5)
    expect((await t.patrol.status()).failure).toBeNull()
  })

  it('dedupes reports and merges them into one run', async () => {
    const t = setup()
    await t.patrol.tick()
    const r = {
      id: 'r1',
      projectId: 'p',
      threadLink: 'cowoo-thread:p/t',
      facts: 'slip',
      impact: 'x'
    }
    expect(await t.patrol.report(r)).toBe('accepted')
    expect(await t.patrol.report(r)).toBe('duplicate')
    await t.patrol.tick()
    expect(t.reviews).toHaveLength(1)
    expect(await t.patrol.tick()).toBeNull()
    expect(await t.patrol.report(r)).toBe('duplicate')
    t.clock.t += 7 * 86400000
    expect(await t.patrol.report(r)).toBe('accepted')
  })

  it('serializes concurrent ticks so actions are not duplicated', async () => {
    const t = setup({ due: local(2026, 3, 2, 9) })
    await Promise.all([t.patrol.tick(), t.patrol.tick(), t.patrol.tick()])
    expect(t.sent).toEqual(['x'])
  })
})

describe('frozen sequence range', () => {
  it('retries with the sequence frozen at start, then picks up later changes next run', async () => {
    const failReads = { n: 1 }
    const t = setup({ changes: () => [{ ref: 'm', projectId: 'p' }], failReads })
    await t.patrol.tick()
    t.clock.t = local(2026, 3, 3, 9, 1)
    const failed = await t.patrol.tick()
    t.seq.n = 9 // new work lands while the run is failing
    t.clock.t += 6 * 60_000
    const ok = await t.patrol.tick()
    expect(ok?.range).toEqual({ after: 0, through: 5 })
    expect(failed?.range).toEqual(ok?.range)
    expect((await t.patrol.status()).checkedThrough).toBe(5)
    t.clock.t = local(2026, 3, 4, 9, 1)
    expect((await t.patrol.tick())?.range).toEqual({ after: 5, through: 9 })
  })
})

it('checkpoints bounded batches and reuses a notification ID only on retry', async () => {
  const t = setup({ changes: () => [{ ref: 'a', projectId: 'p' }] })
  const ids: string[] = []
  const deps = (t.patrol as unknown as { deps: { reviewer: PatrolReviewer } }).deps
  deps.reviewer.review = async (input) => {
    ids.push(input.notificationId)
    if (ids.length === 2) throw new Error('interrupted after publishing')
    return { summary: 'checked' }
  }
  await t.patrol.tick()
  t.seq.n = 241
  t.clock.t = local(2026, 3, 3, 9, 1)
  expect((await t.patrol.tick())?.range).toEqual({ after: 0, through: 120 })
  expect((await t.patrol.tick())?.outcome).toBe('failed')
  expect((await t.patrol.status()).checkedThrough).toBe(120)
  t.clock.t += 6 * 60_000
  expect((await t.patrol.tick())?.range).toEqual({ after: 120, through: 240 })
  expect((await t.patrol.tick())?.range).toEqual({ after: 240, through: 241 })
  expect(ids[1]).toBe(ids[2])
  expect(new Set(ids).size).toBe(3)
})

it('retries the frozen learning range without replaying delivery or observing disabled patrols', async () => {
  const storage = new InMemoryFollowUpStateStorage()
  let now = local(2026, 3, 1, 10),
    enabled = true,
    deliveries = 0,
    attempts = 0
  const patrol = new FollowUpPatrol({
    storage,
    settings: async () => ({ enabled, schedule: '0 9 * * *' }),
    now: () => now,
    upperBound: () => 5,
    readFollowUps: async () => [],
    changes: {
      async readPage(range) {
        expect(range).toEqual({ after: 0, through: 5 })
        return { changes: [{ ref: 'x', projectId: 'a' }], nextAfter: 5, done: true }
      }
    },
    reviewer: {
      async review() {
        deliveries++
        return { summary: 'done' }
      }
    },
    observe: () => {
      if (++attempts === 1) throw Error('retry')
    }
  })
  await patrol.requestCheck()
  await patrol.tick()
  expect((await storage.load())?.learningRetry?.after).toBe(0)
  enabled = false
  now += 300001
  await patrol.tick()
  expect(attempts).toBe(1)
  enabled = true
  await patrol.tick()
  expect(attempts).toBe(2)
  expect(deliveries).toBe(1)
  expect((await storage.load())?.learningRetry).toBeUndefined()
})

it('keeps a recovered observation cursor when the next batch is due in the same tick', async () => {
  const storage = new InMemoryFollowUpStateStorage()
  let now = local(2026, 3, 1, 10),
    through = 5
  const seen: string[] = []
  const patrol = new FollowUpPatrol({
    storage,
    settings: async () => ({ enabled: true, schedule: '0 9 * * *' }),
    now: () => now,
    upperBound: () => through,
    readFollowUps: async () => [],
    changes: {
      async readPage(range) {
        return {
          changes: [{ ref: String(range.through), projectId: 'a' }],
          nextAfter: range.through,
          done: true
        }
      }
    },
    reviewer: {
      async review() {
        return { summary: 'done' }
      }
    },
    observe: (changes) => {
      seen.push(changes[0]!.ref)
      if (seen.length === 1) throw Error('retry')
    }
  })
  await patrol.requestCheck()
  await patrol.tick()
  through = 10
  now += 300001
  await patrol.requestCheck()
  await patrol.tick()
  expect(seen).toEqual(['5', '5', '10'])
  expect((await storage.load())?.learningRetry).toBeUndefined()
})

it('drains a burst of lead reports in bounded batches without losing pending sources', async () => {
  const t = setup()
  for (let i = 0; i < 25; i++) {
    const id = String(i + 100)
    await t.patrol.report({
      id,
      projectId: id,
      threadLink: 'thread/' + id,
      facts: 'blocked',
      impact: 'release'
    })
  }
  for (let i = 0; i < 3; i++) {
    await t.patrol.tick()
    expect(await t.patrol.tick()).toBeNull()
    t.clock.t += 600000
  }
  expect(t.received.map((ids) => ids.length)).toEqual([12, 12, 1])
  expect(new Set(t.received.flat()).size).toBe(25)
})
