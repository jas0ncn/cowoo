import { expect, it, vi } from 'vitest'
import type { ConnectorAllowlistEntry, WooDirectOwner } from '@cowoo/shared'
import type { ConnectorRepository } from './connector-repository.js'
import {
  reconcileLegacyFeishuWooBinding,
  selectDefaultWooDirectOwner
} from './connector-woo-auto-bind.js'

const bot = { id: 'bot', externalAppId: 'app', enabled: false }
const qr: ConnectorAllowlistEntry = {
  id: 'qr',
  idType: 'union_id',
  source: 'qr_scan',
  addedAt: 3,
  verifiedWooAppId: 'app'
}
const paired: ConnectorAllowlistEntry = { ...qr, id: 'paired', source: 'pairing_code', addedAt: 5 }
it('orders existing verification, QR, union ID, recency and ID deterministically', () => {
  const open: ConnectorAllowlistEntry = { ...qr, id: 'open', idType: 'open_id', addedAt: 9 }
  const choices = [paired, open, { ...qr, id: 'older', addedAt: 1 }, qr, { ...qr, id: 'a' }]
  expect(selectDefaultWooDirectOwner(bot, choices)?.id).toBe('a')
  expect(selectDefaultWooDirectOwner(bot, choices.slice(0, 4))?.id).toBe('qr')
  expect(selectDefaultWooDirectOwner(bot, choices.slice(0, 3))?.id).toBe('older')
  expect(selectDefaultWooDirectOwner(bot, [paired, open])?.id).toBe('open')
  expect(selectDefaultWooDirectOwner(bot, [paired, open], new Set(['open']))?.id).toBe('paired')
})
it('migrates once and never replaces removed, disabled or explicitly cleared bindings', async () => {
  let allowlist: ConnectorAllowlistEntry[] = [
    { ...qr, verifiedWooAppId: undefined },
    { ...paired, id: 'legacy', verifiedWooAppId: undefined },
    paired,
    { ...qr, id: 'old', verifiedWooAppId: 'old' },
    { ...qr, id: 'manual', source: 'manual', verifiedWooAppId: undefined }
  ]
  const saveAllowlist = vi.fn((_: string, next: ConnectorAllowlistEntry[]) => {
    allowlist = next
  })
  const repo = {
    getGlobalBot: () => bot,
    ensureProvider: () => ({ allowlist }),
    bots: { saveAllowlist }
  } as unknown as ConnectorRepository
  let owner: WooDirectOwner | null | undefined
  const setOwner = vi.fn(async (_: string, next?: WooDirectOwner) => {
    owner = next
  })
  const run = () =>
    reconcileLegacyFeishuWooBinding(repo, {
      getOwner: () => owner,
      setOwner,
      submitMessage: vi.fn()
    })
  await run()
  expect(allowlist.map((e) => e.verifiedWooAppId)).toEqual(['app', 'app', 'app', 'old', undefined])
  expect(owner).toMatchObject({ id: paired.id, botId: 'bot', appId: 'app' })
  await run()
  allowlist = allowlist.filter((e) => e.id !== paired.id)
  await run()
  expect(owner?.id).toBe(paired.id)
  owner = null
  await run()
  expect(owner).toBeNull()
  expect(saveAllowlist).toHaveBeenCalledTimes(1)
  expect(setOwner).toHaveBeenCalledTimes(1)
})
