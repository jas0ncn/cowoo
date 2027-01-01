import { useEffect, useRef } from 'react'
import { useWorkspaceStore } from '@/state/workspace-store'
import { Badge } from '@/components/ui/badge'
import { buildConnectorBotChatUrl } from '@/lib/connector-links'
import { ConnectorChatLink } from '../settings/connectors/ConnectorChatLink'
import { resolveWooFeishuStatus } from '../settings/connectors/woo-feishu-status'
import { useFeishuWooBotActions } from '../settings/connectors/use-feishu-woo-bot-actions'
import { type WooDirectOwner } from '@cowoo/shared'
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
  layoutReady,
  owner,
  onChange
}: {
  layoutReady: boolean
  owner: WooDirectOwner | null
  onChange: (owner: WooDirectOwner | null) => void
}) {
  const { t } = useTranslation()
  const overview = useConnectorsStore((state) => state.providers.feishu)
  const selectSettingsSection = useUiShellStore((state) => state.selectSettingsSection)

  const daemon = useWorkspaceStore((s) => s.daemon)
  const focus = useUiShellStore((s) => s.settingsFocusTarget)
  const section = useRef<HTMLDivElement>(null)
  const { busy, error, startQr } = useFeishuWooBotActions()
  useEffect(() => {
    if (daemon && !overview) void useConnectorsStore.getState().hydrate(daemon)
  }, [daemon, overview])
  useEffect(() => {
    if (!layoutReady || focus !== 'wooFeishu') return
    section.current?.scrollIntoView({ block: 'center' })
    useUiShellStore.getState().clearSettingsFocusTarget()
  }, [layoutReady, focus])
  const { bot, eligibleAccounts, boundEntry, isDmReady, warningKind } = resolveWooFeishuStatus(
    overview,
    owner
  )
  const label = t('woo.feishuOwner')
  const openConnectors = () => {
    useUiShellStore.getState().selectConnectorChannel('feishu')
    selectSettingsSection('connectors')
  }
  const single = eligibleAccounts.length === 1 && boundEntry
  const ready = <Badge variant="ready">{t('connectors.wooDmReadyBadge')}</Badge>
  return (
    <div ref={section}>
      <SettingsGroup title={t('woo.feishu')} status={isDmReady && ready}>
        <SettingsRow
          label={
            bot ? (
              <ConnectorChatLink
                label={bot.botName || bot.externalAppId}
                url={buildConnectorBotChatUrl('feishu', bot)}
                tooltip={t('connectors.openInFeishu')}
              />
            ) : (
              t('connectors.wooBot')
            )
          }
          description={
            bot && !bot.enabled
              ? t('connectors.status_disabled')
              : bot?.status === 'connected'
                ? t('connectors.wooConnected')
                : t('woo.feishuDisconnected')
          }
          control={
            <div className="flex items-center gap-2">
              {bot && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void startQr(bot.externalAppId, openConnectors)}
                >
                  {t('connectors.reauthorizeQr')}
                </Button>
              )}
              <Button size="xs" variant="outline" onClick={openConnectors}>
                {t('settings.connectorsNav')}
              </Button>
            </div>
          }
        />
        <SettingsRow
          label={label}
          description={
            warningKind === 'account_removed' ? (
              <span className="text-status-attention">{t('connectors.wooDmAccountRemoved')}</span>
            ) : single ? (
              <span className="break-all">
                {[single.displayName, single.id].filter(Boolean).join(' · ')}
              </span>
            ) : eligibleAccounts.length ? (
              t('woo.feishuOwnerDescription')
            ) : (
              t('woo.feishuOwnerVerify')
            )
          }
          control={
            single ? (
              isDmReady ? (
                ready
              ) : (
                <Badge variant="neutral">
                  {bot?.enabled ? t('woo.feishuDisconnected') : t('connectors.status_disabled')}
                </Badge>
              )
            ) : bot && eligibleAccounts.length > 0 ? (
              <Select
                disabled={!bot.enabled}
                value={boundEntry?.id ?? ''}
                onValueChange={(id) => {
                  const account = eligibleAccounts.find((entry) => entry.id === id)
                  if (account)
                    onChange({
                      id,
                      idType: account.idType,
                      botId: bot.id,
                      appId: bot.externalAppId
                    })
                }}
              >
                <SelectTrigger className="w-60 [&>span:first-child]:truncate" aria-label={label}>
                  <SelectValue placeholder={t('woo.feishuOwnerNone')} />
                </SelectTrigger>
                <SelectContent>
                  {eligibleAccounts.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {[entry.displayName, entry.id].filter(Boolean).join(' · ')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null
          }
        />
      </SettingsGroup>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
