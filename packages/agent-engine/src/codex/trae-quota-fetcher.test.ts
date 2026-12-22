import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  fetchTraeQuota,
  mapTraeRateLimitsResponse,
  recordTraeLiveRateLimits
} from './trae-quota-fetcher.js'

describe('trae-quota-fetcher mapping', () => {
  it('maps agentPlan.currentPeriod to a monthly bucket with generic Agent Plan label', () => {
    const snapshot = mapTraeRateLimitsResponse(
      {
        rateLimits: { primary: null, secondary: null, planType: null },
        rateLimitsByLimitId: {},
        personalPlan: null,
        agentPlan: {
          currentPeriod: { quota: 1000, used: 256.4, resetsAt: 1_798_732_800 },
          addonRemainingAfp: 0
        }
      },
      {
        account: { type: 'trae', displayName: 'Alex', accountKind: 'enterprise' },
        now: 12345
      }
    )

    expect(snapshot).toMatchObject({
      engine: 'trae',
      status: 'ok',
      accountLabel: 'Alex',
      planLabel: 'Agent Plan',
      session: null,
      weekly: null,
      updatedAt: 12345,
      buckets: [
        {
          id: 'monthly',
          label: 'Monthly',
          usedPercent: 26,
          resetsAt: 1_798_732_800_000
        }
      ]
    })
  })

  it('maps personalPlan active, unlimited, and noActiveSubscription variants', () => {
    const active = mapTraeRateLimitsResponse(
      {
        rateLimits: {},
        personalPlan: { type: 'active', remainingPercent: 68, endsAt: 1_799_000_000 }
      },
      { now: 1000 }
    )
    expect(active).toMatchObject({
      status: 'ok',
      planLabel: 'Personal',
      buckets: [{ id: 'monthly', usedPercent: 32, resetsAt: 1_799_000_000_000 }]
    })

    const unlimited = mapTraeRateLimitsResponse(
      {
        rateLimits: {},
        personalPlan: { type: 'unlimited', endsAt: 1_799_000_000 }
      },
      { now: 1000 }
    )
    expect(unlimited).toMatchObject({
      status: 'ok',
      planLabel: 'Unlimited',
      buckets: [{ id: 'monthly', usedPercent: 0, resetsAt: 1_799_000_000_000 }]
    })

    const inactive = mapTraeRateLimitsResponse(
      {
        rateLimits: {},
        personalPlan: { type: 'noActiveSubscription' }
      },
      { account: { type: 'trae', accountKind: 'personal' }, now: 1000 }
    )
    expect(inactive.status).toBe('unavailable')
    expect(inactive.errorCode).toBe('missing_credentials')
  })

  it('maps primary/secondary windows by duration and appends extra rateLimitsByLimitId pools', () => {
    const snapshot = mapTraeRateLimitsResponse(
      {
        rateLimits: {
          limitId: 'default',
          planType: 'pro',
          primary: { usedPercent: 72, windowDurationMins: 10_080, resetsAt: 2000 },
          secondary: { usedPercent: 18.4, windowDurationMins: 300, resetsAt: 1000 }
        },
        rateLimitsByLimitId: {
          default: {
            limitId: 'default',
            primary: { usedPercent: 72, windowDurationMins: 10_080, resetsAt: 2000 }
          },
          fast_pool: {
            limitId: 'fast_pool',
            limitName: 'Fast Pool',
            primary: { usedPercent: 45, windowDurationMins: 300, resetsAt: 3000 }
          }
        }
      },
      { now: 500 }
    )

    expect(snapshot).toMatchObject({
      status: 'ok',
      planLabel: 'Pro',
      session: { usedPercent: 18, windowMinutes: 300, resetsAt: 1_000_000 },
      weekly: { usedPercent: 72, windowMinutes: 10_080, resetsAt: 2_000_000 },
      buckets: [
        {
          id: 'fast_pool',
          label: 'Fast Pool',
          usedPercent: 45,
          windowMinutes: 300,
          resetsAt: 3_000_000
        }
      ]
    })
  })

  it('returns unavailable with sign-in guidance when unauthenticated and empty', () => {
    const snapshot = mapTraeRateLimitsResponse(
      { rateLimits: {}, rateLimitsByLimitId: {}, personalPlan: null, agentPlan: null },
      { account: null, requiresAuth: true, now: 200 }
    )
    expect(snapshot).toMatchObject({
      engine: 'trae',
      status: 'unavailable',
      errorCode: 'missing_credentials',
      errorMessage: 'Sign in to TRAE CLI with `traecli login` to view usage.'
    })
  })

  it('only records non-empty live rate limit patches without wiping existing buckets', () => {
    const record = vi.fn()
    recordTraeLiveRateLimits({ rateLimits: { primary: null, secondary: null } }, record)
    expect(record).not.toHaveBeenCalled()

    recordTraeLiveRateLimits(
      {
        rateLimits: {
          primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 5000 }
        }
      },
      record
    )
    expect(record).toHaveBeenCalledWith('trae', {
      session: { usedPercent: 40, windowMinutes: 300, resetsAt: 5_000_000 }
    })
  })
})

describe('fetchTraeQuota subprocess probe', () => {
  it('returns cli_unavailable when traecli binary is missing', async () => {
    const snapshot = await fetchTraeQuota({
      resolveExecutable: async () => null,
      now: () => 1000
    })
    expect(snapshot.status).toBe('error')
    expect(snapshot.errorCode).toBe('cli_unavailable')
  })

  it('spawns app-server with features.memories=false and handles success and auth errors', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-trae-quota-'))
    const script = join(dir, 'traecli.mjs')
    try {
      await writeFile(
        script,
        `import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (JSON.stringify(args) !== JSON.stringify(['app-server', '-c', 'features.memories=false'])) {
  process.exit(2)
}
const mode = process.env.COWOO_TRAE_QUOTA_MODE
createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { traeHome: '/tmp/.trae' } }))
    return
  }
  if (msg.method === 'account/read') {
    const result =
      mode === 'signed-out'
        ? { account: null, requiresAuth: true }
        : { account: { type: 'trae', displayName: 'Dev User', accountKind: 'enterprise' }, requiresAuth: false }
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
    return
  }
  if (msg.method === 'account/rateLimits/read') {
    if (mode === 'rpc-auth-error') {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32600, message: 'No Trae auth token available' } }))
      return
    }
    if (mode === 'signed-out') {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { rateLimits: {}, personalPlan: null, agentPlan: null } }))
      return
    }
    console.log(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        rateLimits: {},
        rateLimitsByLimitId: {},
        personalPlan: null,
        agentPlan: { currentPeriod: { quota: 500, used: 100, resetsAt: 1798732800 }, addonRemainingAfp: 0 }
      }
    }))
  }
})
`
      )

      const ok = await fetchTraeQuota({
        executableOverride: script,
        now: () => 5000
      })
      expect(ok).toMatchObject({
        engine: 'trae',
        status: 'ok',
        accountLabel: 'Dev User',
        planLabel: 'Agent Plan',
        buckets: [{ id: 'monthly', usedPercent: 20, resetsAt: 1_798_732_800_000 }]
      })

      const signedOut = await fetchTraeQuota({
        executableOverride: script,
        env: { COWOO_TRAE_QUOTA_MODE: 'signed-out' },
        now: () => 5000
      })
      expect(signedOut.status).toBe('unavailable')
      expect(signedOut.errorCode).toBe('missing_credentials')

      const authErr = await fetchTraeQuota({
        executableOverride: script,
        env: { COWOO_TRAE_QUOTA_MODE: 'rpc-auth-error' },
        now: () => 5000
      })
      expect(authErr.status).toBe('error')
      expect(authErr.errorCode).toBe('missing_credentials')
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
