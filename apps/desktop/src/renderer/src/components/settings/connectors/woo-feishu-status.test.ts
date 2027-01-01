import { expect, it } from 'vitest'
import type { ConnectorProviderOverview, ConnectorAllowlistEntry } from '@cowoo/shared'
import { resolveWooFeishuStatus } from './woo-feishu-status'
const owner = { id: 'owner', idType: 'union_id', appId: 'app', botId: 'bot' } as const
const entry: ConnectorAllowlistEntry = {
  id: owner.id,
  idType: owner.idType,
  verifiedWooAppId: 'app',
  source: 'qr_scan',
  addedAt: 1
}
function overview(allowlist: ConnectorAllowlistEntry[], enabled = true) {
  return {
    enabled: true,
    defaultBot: { id: 'bot', externalAppId: 'app', status: 'connected', enabled },
    allowlist
  } as ConnectorProviderOverview
}
it('requires a connected enabled bot and current app verification for DM readiness', () => {
  expect(resolveWooFeishuStatus(undefined, owner)).toMatchObject({
    isDmReady: false,
    warningKind: null
  })
  expect(resolveWooFeishuStatus(overview([entry]), owner)).toMatchObject({
    isDmReady: true,
    boundEntry: entry,
    warningKind: null
  })
  expect(resolveWooFeishuStatus(overview([entry], false), owner)).toMatchObject({
    isDmReady: false,
    boundEntry: entry,
    warningKind: null
  })
  expect(resolveWooFeishuStatus(overview([{ ...entry, source: 'manual' }]))).toMatchObject({
    warningKind: 'manual_only',
    eligibleAccounts: []
  })
  expect(resolveWooFeishuStatus(overview([])).warningKind).toBe('verify_needed')
  expect(
    resolveWooFeishuStatus(overview([{ ...entry, verifiedWooAppId: 'old' }])).eligibleAccounts
  ).toEqual([])
})
it('does not silently select a fallback when the linked account disappears', () => {
  for (const entries of [[], [{ ...entry, id: 'second' }]])
    expect(resolveWooFeishuStatus(overview(entries), owner)).toMatchObject({
      warningKind: 'account_removed',
      boundEntry: null,
      isDmReady: false,
      eligibleAccounts: entries
    })
})
