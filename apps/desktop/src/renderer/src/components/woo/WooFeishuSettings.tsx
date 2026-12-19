import { isVerifiedWooBotAccount, sameWooDirectOwner, type WooDirectOwner } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useConnectorsStore } from '@/state/connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'

export function WooFeishuSettings({
  owner,
  onChange
}: {
  owner: WooDirectOwner | null
  onChange: (owner: WooDirectOwner | null) => void
}) {
  const { t } = useTranslation()
  const overview = useConnectorsStore((state) => state.providers.feishu)
  const selectSettingsSection = useUiShellStore((state) => state.selectSettingsSection)
  const bot = overview?.defaultBot
  const accounts =
    overview?.enabled && bot?.enabled
      ? overview.allowlist
          .filter((entry) => isVerifiedWooBotAccount(entry, bot.externalAppId))
          .map((entry) => ({
            key: `${entry.idType}:${entry.id}`,
            label: entry.displayName ? `${entry.displayName} · ${entry.id}` : entry.id,
            owner: { id: entry.id, idType: entry.idType, botId: bot.id, appId: bot.externalAppId }
          }))
      : []
  const selected =
    owner && accounts.find(({ owner: candidate }) => sameWooDirectOwner(owner, candidate))
  const label = t('woo.feishuOwner', 'Your Feishu account')

  return (
    <SettingsGroup title={t('woo.feishu', 'Feishu')}>
      <SettingsRow
        label={bot?.botName || t('connectors.wooBot', 'Woo Bot')}
        description={
          bot?.status === 'connected'
            ? t('connectors.wooConnected', 'Woo Bot connected')
            : t('woo.feishuDisconnected', 'Woo Bot is disconnected.')
        }
        control={
          <Button variant="outline" onClick={() => selectSettingsSection('connectors')}>
            {t('settings.connectorsNav', 'Connectors')}
          </Button>
        }
      />
      <SettingsRow
        label={label}
        description={
          accounts.length
            ? t('woo.feishuOwnerDescription', 'Allow this account to message Woo in Feishu.')
            : t(
                'woo.feishuOwnerVerify',
                'Verify your account with the current Woo Bot in Connectors.'
              )
        }
        control={
          <Select
            value={selected?.key ?? (owner ? '' : 'none')}
            disabled={!owner && !accounts.length}
            onValueChange={(key) => {
              if (key === 'none') {
                onChange(null)
              } else {
                const account = accounts.find((item) => item.key === key)
                if (account) onChange(account.owner)
              }
            }}
          >
            <SelectTrigger
              className="w-60 max-w-full [&>span:first-child]:truncate"
              aria-label={label}
            >
              <SelectValue
                placeholder={t('woo.feishuOwnerUnavailable', 'Selected account unavailable')}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">
                {t('woo.feishuOwnerNone', 'No account selected')}
              </SelectItem>
              {accounts.map(({ key, label: accountLabel }) => (
                <SelectItem key={key} value={key}>
                  {accountLabel}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </SettingsGroup>
  )
}
