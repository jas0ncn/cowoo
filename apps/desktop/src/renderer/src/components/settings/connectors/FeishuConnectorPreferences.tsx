import type { ConnectorProviderOverview, ConnectorProviderSettings } from '@cowoo/shared'
import { Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import { ConnectorManualForm } from './ConnectorManualForm'

export function FeishuConnectorPreferences({
  overview,
  manualOpen,
  busy,
  error,
  onToggleManual,
  submitManual,
  onUpdateSettings
}: {
  readonly overview: ConnectorProviderOverview
  readonly manualOpen: boolean
  readonly busy: boolean
  readonly error: string | null
  onToggleManual(): void
  submitManual(input: {
    appId: string
    appSecret: string
    domain: 'feishu' | 'lark'
  }): Promise<void>
  onUpdateSettings(patch: Partial<ConnectorProviderSettings>): void
}) {
  const { t } = useTranslation()
  return (
    <SettingsGroup title={t('connectors.feishuPreferences', 'Preferences')}>
      <SettingsRow
        label={t('connectors.mentionFreeTitle', 'Mention-free group replies')}
        description={t(
          'connectors.mentionFreeDesc',
          'Allows replying in synced groups without @Bot. May require workspace admin approval.'
        )}
        control={
          <Switch
            aria-label={t('connectors.mentionFreeTitle', 'Mention-free group replies')}
            checked={overview.settings.mentionFreeGroupReplies}
            onCheckedChange={(mentionFreeGroupReplies) =>
              onUpdateSettings({ mentionFreeGroupReplies })
            }
          />
        }
      />

      <SettingsRow
        label={t('connectors.autoReplyForwardedTitle')}
        description={t('connectors.autoReplyForwardedDesc')}
        control={
          <Switch
            aria-label={t('connectors.autoReplyForwardedTitle')}
            checked={overview.settings.autoReplyForwardedMessages}
            onCheckedChange={(autoReplyForwardedMessages) =>
              onUpdateSettings({ autoReplyForwardedMessages })
            }
          />
        }
      />
      <div>
        <SettingsRow
          label={t('connectors.manualCredentials', 'Manual credentials')}
          description={t(
            'connectors.manualCredentialsDesc',
            'Enter an App ID and App Secret for an app your IT team created.'
          )}
          control={
            <Button
              type="button"
              size="icon-sm"
              variant={manualOpen ? 'secondary' : 'ghost'}
              aria-expanded={manualOpen}
              aria-label={t('connectors.manualCredentials', 'Manual credentials')}
              title={t('connectors.manualCredentials', 'Manual credentials')}
              onClick={onToggleManual}
            >
              <Settings2 className="size-4" />
            </Button>
          }
        />
        {manualOpen && (
          <div className="pb-3">
            <ConnectorManualForm busy={busy} error={error} onSubmit={submitManual} />
          </div>
        )}
      </div>
    </SettingsGroup>
  )
}
