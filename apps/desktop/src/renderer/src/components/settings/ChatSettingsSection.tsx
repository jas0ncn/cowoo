import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useUiShellStore, type ComposerDispatchMode } from '@/state/ui-shell-store'
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsGroup'

export function ChatSettingsSection() {
  const { t } = useTranslation()
  const composerDispatchMode = useUiShellStore((s) => s.composerDispatchMode)
  const setComposerDispatchMode = useUiShellStore((s) => s.setComposerDispatchMode)
  const label = t('settings.composerDispatch', 'Composer dispatch')
  return (
    <SettingsSection title={t('settings.chat', 'Chat')}>
      <SettingsGroup title={t('settings.composerGroup', 'Composer')}>
        <SettingsRow
          label={label}
          description={t(
            'settings.composerDispatchHint',
            'Choose how agents are addressed: an explicit assignee row, or quick @ mentions in the message.'
          )}
          control={
            <Select
              value={composerDispatchMode}
              onValueChange={(value) => setComposerDispatchMode(value as ComposerDispatchMode)}
            >
              <SelectTrigger aria-label={label} className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="assignee">
                  {t('settings.composerDispatchAssignee', 'Explicit assignee')}
                </SelectItem>
                <SelectItem value="mention">
                  {t('settings.composerDispatchMention', 'Quick @ mention')}
                </SelectItem>
              </SelectContent>
            </Select>
          }
        />
      </SettingsGroup>
    </SettingsSection>
  )
}
