import { describe, expect, it } from 'vitest'
import { fetchCodexQuota, mapCodexRateLimitsPayload } from './codex-quota-fetcher.js'

describe('codex-quota-fetcher', () => {
  it('maps primary and secondary windows by duration and converts reset seconds to ms', () => {
    const snapshot = mapCodexRateLimitsPayload(
      {
        primary: { usedPercent: 24.6, windowDurationMins: 300, resetsAt: 1_796_400_000 },
        secondary: { usedPercent: 51, windowDurationMins: 10080, resetsAt: 1_796_900_000 },
        planType: 'plus'
      },
      12345
    )

    expect(snapshot).toMatchObject({
      engine: 'codex',
      status: 'ok',
      planLabel: 'Plus',
      updatedAt: 12345,
      session: { usedPercent: 25, windowMinutes: 300, resetsAt: 1_796_400_000_000 },
      weekly: { usedPercent: 51, windowMinutes: 10_080, resetsAt: 1_796_900_000_000 }
    })
  })

  it('swaps windows if secondary is 5h and primary is 7d', () => {
    const snapshot = mapCodexRateLimitsPayload(
      {
        primary: { usedPercent: 80, windowDurationMins: 10081, resetsAt: 2000 },
        secondary: { usedPercent: 10, windowDurationMins: 299, resetsAt: 1000 }
      },
      999
    )
    expect(snapshot.session?.usedPercent).toBe(10)
    expect(snapshot.weekly?.usedPercent).toBe(80)
  })

  it('maps enterprise individual spend limits to a monthly quota', () => {
    const snapshot = mapCodexRateLimitsPayload({
      planType: 'enterprise',
      individualLimit: { remainingPercent: 73.5, resetsAt: 1_796_400_000 }
    })

    expect(snapshot).toMatchObject({
      planLabel: 'Enterprise',
      session: null,
      weekly: null,
      buckets: [{ id: 'monthly', usedPercent: 27, resetsAt: 1_796_400_000_000 }]
    })
  })

  it('returns cli_unavailable when codex binary is missing', async () => {
    const snapshot = await fetchCodexQuota({
      resolveExecutable: async () => null,
      now: () => 1000
    })
    expect(snapshot.status).toBe('error')
    expect(snapshot.errorCode).toBe('cli_unavailable')
  })
})
