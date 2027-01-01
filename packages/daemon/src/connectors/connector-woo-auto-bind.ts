import {
  isVerifiedWooBotAccount,
  sameWooDirectOwner,
  type ConnectorAllowlistEntry,
  type WooDirectOwner
} from '@cowoo/shared'
import type { ConnectorBotRecord, ConnectorRepository } from './connector-repository.js'
import type { WooDirectBridge } from './connector-woo-direct.js'

export function selectDefaultWooDirectOwner(
  bot: Pick<ConnectorBotRecord, 'id' | 'externalAppId'>,
  entries: readonly ConnectorAllowlistEntry[],
  migrated = new Set<string>()
): WooDirectOwner | null {
  const [entry] = entries
    .filter((e) => isVerifiedWooBotAccount(e, bot.externalAppId))
    .toSorted(
      (a, b) =>
        Number(migrated.has(a.id)) - Number(migrated.has(b.id)) ||
        Number(b.source === 'qr_scan') - Number(a.source === 'qr_scan') ||
        Number(b.idType === 'union_id') - Number(a.idType === 'union_id') ||
        b.addedAt - a.addedAt ||
        a.id.localeCompare(b.id)
    )
  return entry
    ? { botId: bot.id, appId: bot.externalAppId, id: entry.id, idType: entry.idType }
    : null
}

export async function reconcileLegacyFeishuWooBinding(
  repo: ConnectorRepository,
  bridge?: WooDirectBridge
) {
  if (!bridge?.setOwner) return
  const bot = repo.getGlobalBot('feishu')
  if (!bot) return
  const migrated = new Set<string>()
  const entries = repo.ensureProvider('feishu').allowlist.map((entry) => {
    if (
      (entry.source !== 'qr_scan' && entry.source !== 'pairing_code') ||
      entry.verifiedWooAppId !== undefined
    )
      return entry
    migrated.add(entry.id)
    return { ...entry, verifiedWooAppId: bot.externalAppId }
  })
  if (migrated.size) repo.bots.saveAllowlist('feishu', entries)
  // Null and stale owners both record a previous decision. Never pick a replacement on startup.
  if (bridge.getOwner('feishu') !== undefined) return
  const candidate = selectDefaultWooDirectOwner(bot, entries, migrated)
  if (candidate) await bridge.setOwner('feishu', candidate)
}

export async function bindVerifiedAccount(
  repo: ConnectorRepository,
  bridge: WooDirectBridge | undefined,
  bot: ConnectorBotRecord,
  scanner?: Pick<WooDirectOwner, 'id' | 'idType'>
) {
  if (!bridge?.setOwner || bot.provider !== 'feishu' || bot.scope !== 'global') return false
  const candidate = scanner
    ? { botId: bot.id, appId: bot.externalAppId, ...scanner }
    : selectDefaultWooDirectOwner(bot, repo.ensureProvider('feishu').allowlist)
  const current = bridge.getOwner('feishu')
  // Recheck inside the settings queue in case two verifications complete together.
  const canBind = (owner: typeof current) => {
    const active = repo.getGlobalBot('feishu')
    if (active?.id !== bot.id || active.externalAppId !== bot.externalAppId) return false
    if (owner && repo.canSelectWooDirectOwner('feishu', owner, { ignoreBotEnabled: true }))
      return false
    if (!scanner && owner?.appId === bot.externalAppId) return false
    return !!candidate || !!owner
  }
  if (canBind(current)) await bridge.setOwner('feishu', candidate ?? undefined, canBind)
  const owner = bridge.getOwner('feishu')
  return !!(owner && candidate && sameWooDirectOwner(owner, candidate))
}
