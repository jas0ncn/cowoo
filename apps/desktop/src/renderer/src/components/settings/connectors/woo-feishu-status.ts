import {
  isVerifiedWooBotAccount,
  type ConnectorProviderOverview,
  type WooDirectOwner
} from '@cowoo/shared'
export type WooFeishuWarningKind = 'account_removed' | 'manual_only' | 'verify_needed'
export function resolveWooFeishuStatus(
  overview: ConnectorProviderOverview | undefined,
  owner?: WooDirectOwner | null
) {
  const bot = overview?.defaultBot ?? null
  const eligibleAccounts =
    overview?.enabled && bot
      ? overview.allowlist.filter((entry) => isVerifiedWooBotAccount(entry, bot.externalAppId))
      : []
  const matches = bot && owner && owner.botId === bot.id && owner.appId === bot.externalAppId
  const boundEntry = matches
    ? (eligibleAccounts.find((entry) => entry.id === owner.id && entry.idType === owner.idType) ??
      null)
    : null
  const isDmReady = Boolean(bot?.enabled && bot.status === 'connected' && boundEntry)
  const warningKind: WooFeishuWarningKind | null =
    !overview?.enabled || !bot?.enabled || boundEntry
      ? null
      : matches
        ? 'account_removed'
        : !eligibleAccounts.length && overview.allowlist.some((e) => e.source === 'manual')
          ? 'manual_only'
          : 'verify_needed'
  return { bot, eligibleAccounts, boundEntry, isDmReady, warningKind }
}
export type WooFeishuStatus = ReturnType<typeof resolveWooFeishuStatus>
