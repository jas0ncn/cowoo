import type { NotificationDeliveryMode } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  useNotificationSettingsStore,
  type NotificationTypeSettingKey
} from '@/state/notification-settings-store'
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsGroup'

interface TypeRow {
  readonly key: NotificationTypeSettingKey
  readonly labelKey: string
  readonly labelDefault: string
}

const ACTIVITY_ROWS: readonly TypeRow[] = [
  {
    key: 'turnCompleted',
    labelKey: 'settings.notifyTurnCompleted',
    labelDefault: 'Turn completed'
  },
  {
    key: 'automationFinished',
    labelKey: 'settings.notifyAutomationFinished',
    labelDefault: 'Automation finished'
  }
]

const ATTENTION_ROWS: readonly TypeRow[] = [
  {
    key: 'approvalRequired',
    labelKey: 'settings.notifyApprovalRequired',
    labelDefault: 'Approval required'
  },
  {
    key: 'questionAsked',
    labelKey: 'settings.notifyQuestionAsked',
    labelDefault: 'Question asked'
  },
  {
    key: 'handoffConfirmation',
    labelKey: 'settings.notifyHandoffConfirmation',
    labelDefault: 'Handoff confirmation'
  }
]

const FAILURE_ROWS: readonly TypeRow[] = [
  { key: 'turnFailed', labelKey: 'settings.notifyTurnFailed', labelDefault: 'Turn failed' }
]

function DeliveryModeSelect({
  value,
  disabled,
  onChange
}: {
  value: NotificationDeliveryMode
  disabled: boolean
  onChange(mode: NotificationDeliveryMode): void
}) {
  const { t } = useTranslation()
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as NotificationDeliveryMode)}
      disabled={disabled}
    >
      <SelectTrigger className="min-w-[148px]" aria-label={t('settings.notifyMode', 'Delivery')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="off">{t('settings.notifyModeOff', 'Off')}</SelectItem>
        <SelectItem value="when_unfocused">
          {t('settings.notifyModeWhenUnfocused', 'When unfocused')}
        </SelectItem>
        <SelectItem value="always">{t('settings.notifyModeAlways', 'Always')}</SelectItem>
      </SelectContent>
    </Select>
  )
}

export function NotificationsSettingsSection() {
  const { t } = useTranslation()
  const settings = useNotificationSettingsStore((s) => s.settings)
  const setEnabled = useNotificationSettingsStore((s) => s.setEnabled)
  const setSound = useNotificationSettingsStore((s) => s.setSound)
  const setTypeMode = useNotificationSettingsStore((s) => s.setTypeMode)

  function renderRows(rows: readonly TypeRow[]) {
    return rows.map((row) => (
      <SettingsRow
        key={row.key}
        label={t(row.labelKey, row.labelDefault)}
        control={
          <DeliveryModeSelect
            value={settings.types[row.key]}
            disabled={!settings.enabled}
            onChange={(mode) => setTypeMode(row.key, mode)}
          />
        }
      />
    ))
  }

  return (
    <SettingsSection title={t('settings.notificationsNav', 'Notifications')}>
      <SettingsGroup title={t('settings.notificationsGeneral', 'General')}>
        <SettingsRow
          label={t('settings.notifyMaster', 'Desktop notifications')}
          description={t(
            'settings.notifyMasterHint',
            'Show native OS notifications for Cowoo activity in the background.'
          )}
          control={
            <Switch
              aria-label={t('settings.notifyMaster', 'Desktop notifications')}
              checked={settings.enabled}
              onCheckedChange={setEnabled}
            />
          }
        />
        <SettingsRow
          label={t('settings.notifySound', 'Notification sound')}
          description={t(
            'settings.notifySoundHint',
            'Play the system notification sound with each alert.'
          )}
          control={
            <Switch
              aria-label={t('settings.notifySound', 'Notification sound')}
              checked={settings.sound}
              disabled={!settings.enabled}
              onCheckedChange={setSound}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('settings.notifyGroupActivity', 'Task activity')}>
        {renderRows(ACTIVITY_ROWS)}
      </SettingsGroup>

      <SettingsGroup title={t('settings.notifyGroupAttention', 'Needs your attention')}>
        {renderRows(ATTENTION_ROWS)}
      </SettingsGroup>

      <SettingsGroup title={t('settings.notifyGroupFailures', 'Failures')}>
        {renderRows(FAILURE_ROWS)}
      </SettingsGroup>
    </SettingsSection>
  )
}
