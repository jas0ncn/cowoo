import { useTranslation } from 'react-i18next'
import cowooLogo from '@/assets/cowoo-logo.webp'
import { Button } from '@/components/ui/button'
import { useReleaseNotesStore } from '@/state/release-notes-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { AppUpdateRow } from './AppUpdateRow'
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsGroup'

export function AboutSettingsSection() {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage || i18n.language || 'en'
  const releaseNotesStatus = useReleaseNotesStore((s) => s.status)
  const currentReleaseNotes = useReleaseNotesStore((s) => s.currentNotes)
  const openReleaseNotes = useReleaseNotesStore((s) => s.openCurrent)
  const buildTimeLabel = (() => {
    const raw = import.meta.env.VITE_COWOO_BUILD_TIME
    const parsed = new Date(raw)
    if (Number.isNaN(parsed.getTime())) return raw
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(parsed)
  })()

  return (
    <SettingsSection
      title={t('settings.about', 'About')}
      headerAction={<img src={cowooLogo} width="84" height="39" alt="Cowoo" />}
    >
      <SettingsGroup title={t('settings.aboutVersion', 'Version')}>
        <SettingsRow
          label={t('settings.aboutCurrentVersion', 'Current Version')}
          control={
            <div className="flex flex-col items-end py-1 text-right">
              <div className="text-sm font-medium text-foreground">
                v{import.meta.env.VITE_COWOO_VERSION}-{import.meta.env.VITE_COWOO_COMMIT}
              </div>
              <div className="text-xs mt-0.5 tabular-nums text-muted-foreground">
                {buildTimeLabel}
              </div>
              {releaseNotesStatus === 'ready' &&
                (currentReleaseNotes ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="mt-0.5 h-auto px-0 py-0 text-xs"
                    onClick={openReleaseNotes}
                  >
                    {t('releaseNotes.viewCurrent', 'View release notes')}
                  </Button>
                ) : (
                  <span className="mt-0.5 text-xs text-muted-foreground">
                    {t('updates.noReleaseNotes', 'Release notes are unavailable for this version.')}
                  </span>
                ))}
            </div>
          }
        />
        <AppUpdateRow />
      </SettingsGroup>
      <SettingsGroup title={t('welcome.help')}>
        <SettingsRow
          label={t('welcome.name')}
          control={
            <Button variant="outline" onClick={useUiShellStore.getState().openWelcome}>
              {t('welcome.replay')}
            </Button>
          }
        />
      </SettingsGroup>
    </SettingsSection>
  )
}
