import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearClaudeRejectedTokenCache,
  fetchClaudeQuota,
  mapClaudeOAuthUsageResponse,
  mapClaudeRateLimitEvent,
  parseClaudeCredentialsPayload
} from './claude-quota-fetcher.js'

describe('claude-quota-fetcher', () => {
  beforeEach(() => {
    clearClaudeRejectedTokenCache()
  })

  it('parses OAuth credentials and formats max tier plan labels', () => {
    const parsed = parseClaudeCredentialsPayload(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: 'tok-123',
          refreshToken: 'ref-456',
          subscriptionType: 'max',
          rateLimitTier: 'default_claude_max_20x'
        }
      })
    )
    expect(parsed).toEqual({
      token: 'tok-123',
      hasRefreshToken: true,
      planLabel: 'Max 20x'
    })
  })

  it('maps five_hour, seven_day, and scoped weekly limits', () => {
    const snapshot = mapClaudeOAuthUsageResponse(
      {
        five_hour: { utilization: 42.4, resets_at: '2026-12-04T18:00:00Z' },
        seven_day: { utilization: 18, resets_at: 1_796_400_000 },
        limits: [
          {
            kind: 'weekly_scoped',
            percent: 65,
            resets_at: '2026-12-08T00:00:00Z',
            scope: { model: { display_name: 'Sonnet' } }
          }
        ]
      },
      'Pro',
      1_000_000
    )

    expect(snapshot.status).toBe('ok')
    expect(snapshot.planLabel).toBe('Pro')
    expect(snapshot.session).toEqual({
      usedPercent: 42,
      windowMinutes: 300,
      resetsAt: Date.parse('2026-12-04T18:00:00Z')
    })
    expect(snapshot.weekly).toEqual({
      usedPercent: 18,
      windowMinutes: 10_080,
      resetsAt: 1_796_400_000_000
    })
    expect(snapshot.buckets).toHaveLength(1)
    expect(snapshot.buckets[0]).toMatchObject({
      id: 'weekly-sonnet',
      label: 'Sonnet (7d)',
      usedPercent: 65
    })
  })

  it('marks missing credentials as unavailable instead of error', async () => {
    const snapshot = await fetchClaudeQuota({
      readCredentials: async () => null,
      now: () => 5000
    })
    expect(snapshot.status).toBe('unavailable')
    expect(snapshot.errorCode).toBe('missing_credentials')
  })

  it('caches rejected token fingerprint after 401 and skips duplicate network calls', async () => {
    const fetchMock = vi.fn(async () => new Response('Unauthorized', { status: 401 }))
    const readCreds = vi
      .fn()
      .mockResolvedValue({ token: 'expired-tok', hasRefreshToken: true, planLabel: 'Pro' })

    const first = await fetchClaudeQuota({
      readCredentials: readCreds,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 10_000
    })
    expect(first.status).toBe('error')
    expect(first.errorCode).toBe('token_expired')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const second = await fetchClaudeQuota({
      readCredentials: readCreds,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 20_000
    })
    expect(second.errorCode).toBe('token_expired')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('parses Retry-After on 429 responses', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '120' } })
    )
    const snapshot = await fetchClaudeQuota({
      readCredentials: async () => ({ token: 'tok', hasRefreshToken: false, planLabel: null }),
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 10_000
    })
    expect(snapshot.status).toBe('error')
    expect(snapshot.errorCode).toBe('rate_limited')
    expect(snapshot.retryAt).toBe(130_000)
  })

  it('maps live SDK rate_limit_event payloads', () => {
    expect(
      mapClaudeRateLimitEvent({
        type: 'rate_limit_event',
        rate_limit_info: {
          rateLimitType: 'five_hour',
          utilization: 0.37,
          resetsAt: 1_796_400_000
        }
      })
    ).toEqual({
      session: {
        usedPercent: 37,
        windowMinutes: 300,
        resetsAt: 1_796_400_000_000
      }
    })
  })
})
