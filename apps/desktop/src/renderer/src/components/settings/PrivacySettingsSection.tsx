import { useTranslation } from 'react-i18next'
import { DaemonLogRow } from './DaemonLogRow'
import { SettingsGroup, SettingsSection } from './SettingsGroup'
import { PermissionList } from '../welcome/WelcomePermissions'

export function PrivacySettingsSection() {
  const { t } = useTranslation()
  return (
    <SettingsSection title={t('settings.privacyDiagnostics', 'Privacy & Diagnostics')}>
      <section>
        <h3 className="px-0.5 text-[15px] font-semibold">{t('welcome.permissionsTitle')}</h3>
        <PermissionList inSettings />
      </section>
      <SettingsGroup title={t('settings.diagnostics', 'Diagnostics')}>
        <DaemonLogRow />
      </SettingsGroup>
    </SettingsSection>
  )
}
