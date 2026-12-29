import { describe, expect, it } from 'vitest'
import {
  ConnectorIdentityCache,
  CONTACT_NEGATIVE_CACHE_TTL_MS,
  FEISHU_CONTACT_OUT_OF_SCOPE_CODE,
  FEISHU_CONTACT_PERMISSION_DENIED_CODE
} from './connector-identity-cache.js'

describe('connector-identity-cache', () => {
  it('isolates learned names per appId and bridges allowlist union_id displayName to senderOpenId', () => {
    const cache = new ConnectorIdentityCache()

    cache.learnFromInboundMessage(
      'cli_app_a',
      {
        senderOpenId: 'ou_owner_app_a',
        senderUnionId: 'on_owner',
        mentions: [{ key: '@_user_1', openId: 'ou_colleague_a', name: 'Wei Shi' }]
      },
      [
        {
          id: 'on_owner',
          idType: 'union_id',
          displayName: 'Owner George',
          source: 'qr_scan',
          addedAt: 1
        }
      ]
    )

    expect(cache.getName('cli_app_a', 'ou_owner_app_a')).toBe('Owner George')
    expect(cache.getName('cli_app_a', 'on_owner')).toBe('Owner George')
    expect(cache.getName('cli_app_a', 'ou_colleague_a')).toBe('Wei Shi')
    // App B remains completely isolated.
    expect(cache.getName('cli_app_b', 'ou_owner_app_a')).toBeUndefined()
    expect(cache.getKnownNames('cli_app_b').size).toBe(0)

    // Fallback labels are never stored as real names.
    cache.learn('cli_app_a', 'ou_fallback', 'User (ou_fallbac…)')
    expect(cache.getName('cli_app_a', 'ou_fallback')).toBeUndefined()
  })

  it('trips per-app circuit breaker on 99991672 and applies 5-minute negative cache on 41050', () => {
    const cache = new ConnectorIdentityCache()
    const t0 = 1_700_000_000_000

    // 41050 negative-caches only the specific openId for 5 minutes.
    cache.recordContactApiError('cli_app_a', 'ou_hidden', FEISHU_CONTACT_OUT_OF_SCOPE_CODE, t0)
    expect(cache.isContactApiSkipped('cli_app_a', 'ou_hidden', t0 + 1_000)).toBe(true)
    expect(cache.isContactApiSkipped('cli_app_a', 'ou_other', t0 + 1_000)).toBe(false)
    expect(
      cache.isContactApiSkipped('cli_app_a', 'ou_hidden', t0 + CONTACT_NEGATIVE_CACHE_TTL_MS + 1)
    ).toBe(false)

    // Learning a name passively clears negative cache for that user.
    cache.recordContactApiError('cli_app_a', 'ou_hidden', FEISHU_CONTACT_OUT_OF_SCOPE_CODE, t0)
    cache.learn('cli_app_a', 'ou_hidden', 'Hidden Colleague')
    expect(cache.isContactApiSkipped('cli_app_a', 'ou_hidden', t0 + 1_000)).toBe(false)

    // 99991672 trips circuit breaker for the entire app, without affecting other apps.
    cache.recordContactApiError('cli_app_a', 'ou_any', FEISHU_CONTACT_PERMISSION_DENIED_CODE, t0)
    expect(cache.isContactApiSkipped('cli_app_a', 'ou_other', t0 + 999_999)).toBe(true)
    expect(cache.isContactApiSkipped('cli_app_b', 'ou_other', t0 + 1_000)).toBe(false)
  })

  it('caches cross-app mention openId -> appId (and non-bot null) isolated per receiving app', () => {
    const cache = new ConnectorIdentityCache()
    expect(cache.getMentionAppId('cli_chief', 'ou_lead_seen_by_chief')).toBeUndefined()

    cache.learnMentionAppId('cli_chief', 'ou_lead_seen_by_chief', 'cli_lead')
    cache.learnMentionAppId('cli_chief', 'ou_human_seen_by_chief', null)

    expect(cache.getMentionAppId('cli_chief', 'ou_lead_seen_by_chief')).toBe('cli_lead')
    expect(cache.getMentionAppId('cli_chief', 'ou_human_seen_by_chief')).toBeNull()
    // Isolated per receiving app.
    expect(cache.getMentionAppId('cli_lead', 'ou_lead_seen_by_chief')).toBeUndefined()
  })
})
