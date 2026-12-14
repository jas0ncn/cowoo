import {
  isVerifiedChiefBotAccount,
  sameChiefDirectOwner,
  type ChiefDirectOwner
} from '@cowoo/shared'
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

export function ChiefFeishuSettings({
  owner,
  onChange
}: {
  owner: ChiefDirectOwner | null
  onChange: (owner: ChiefDirectOwner | null) => void
}) {
  const { t } = useTranslation()
  const overview = useConnectorsStore((state) => state.providers.feishu)
  const selectSettingsSection = useUiShellStore((state) => state.selectSettingsSection)
  const bot = overview?.defaultBot
  const accounts =
    overview?.enabled && bot?.enabled
      ? overview.allowlist
          .filter((entry) => isVerifiedChiefBotAccount(entry, bot.externalAppId))
          .map((entry) => ({
            key: `${entry.idType}:${entry.id}`,
            label: entry.displayName ? `${entry.displayName} · ${entry.id}` : entry.id,
            owner: { id: entry.id, idType: entry.idType, botId: bot.id, appId: bot.externalAppId }
          }))
      : []
  const selected =
    owner && accounts.find(({ owner: candidate }) => sameChiefDirectOwner(owner, candidate))
  const label = t('chief.feishuOwner', 'Your Feishu account')

  return (
    <SettingsGroup title={t('chief.feishu', 'Feishu')}>
      <SettingsRow
        label={bot?.botName || t('connectors.chiefBot', 'Chief Bot')}
        description={
          bot?.status === 'connected'
            ? t('connectors.chiefConnected', 'Chief Bot connected')
            : t('chief.feishuDisconnected', 'Chief Bot is disconnected.')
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
            ? t('chief.feishuOwnerDescription', 'Allow this account to message Chief in Feishu.')
            : t(
                'chief.feishuOwnerVerify',
                'Verify your account with the current Chief Bot in Connectors.'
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
                placeholder={t('chief.feishuOwnerUnavailable', 'Selected account unavailable')}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">
                {t('chief.feishuOwnerNone', 'No account selected')}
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
