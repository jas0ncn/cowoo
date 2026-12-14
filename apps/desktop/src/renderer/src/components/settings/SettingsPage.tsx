import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import type { DocumentAppearance } from '@/app-shell/use-document-theme'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'
import { hasNativeScreenSnap, resolveSettingsNavigation } from './screen-snap-settings-navigation'
import { ScreenSnapSettingsSection } from './ScreenSnapSettingsSection'
import { useUiShellStore } from '@/state/ui-shell-store'
import { ArchivedProjectsSection } from './ArchivedProjectsSection'
import { ArchivedAgentsSettingsSection } from './ArchivedAgentsSettingsSection'
import { ChiefSettingsSection } from '@/components/chief/ChiefSettingsSection'
import { AboutSettingsSection } from './AboutSettingsSection'
import { AgentAccountsSettingsSection } from './AgentAccountsSettingsSection'
import { BrowserSettingsSection } from './BrowserSettingsSection'
import { ConnectorsSettingsSection } from './connectors/ConnectorsSettingsSection'
import { EnginesSettingsSection } from './EnginesSettingsSection'
import { ExternalSessionsSettingsSection } from './ExternalSessionsSettingsSection'
import { GrowthSettingsSection } from '@/components/growth/GrowthSettingsSection'
import { GeneralSettingsSection } from './GeneralSettingsSection'
import { NotificationsSettingsSection } from './NotificationsSettingsSection'
import { PrivacySettingsSection } from './PrivacySettingsSection'
import { AppStatusBar } from '@/components/status-bar/AppStatusBar'
import { SettingsSidebar } from './SettingsSidebar'
import { SkillsSettingsSection } from './SkillsSettingsSection'

export function SettingsPage({ appearance }: { appearance: DocumentAppearance }) {
  const closeSettings = useUiShellStore((s) => s.closeSettings)
  const language = useUiShellStore((s) => s.language)
  const setLanguage = useUiShellStore((s) => s.setLanguage)
  const { t } = useTranslation()
  const requested = useUiShellStore((s) => s.settingsSection)
  const setActiveSection = useUiShellStore((s) => s.selectSettingsSection)

  const native = hasNativeScreenSnap()
  const [snap, setSnap] = useScreenSnapSettings(
    native && (requested === 'screenSnap' ? 'live' : 'once')
  )
  const { activeSection, showScreenSnap } = resolveSettingsNavigation(requested, native, snap)

  useEffect(() => {
    if (activeSection !== requested) setActiveSection(activeSection)
  }, [activeSection, requested, setActiveSection])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (canDismissOnEscape(event) && !useUiShellStore.getState().welcomeOpen) {
        closeSettings()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [closeSettings])

  return (
    <div className="flex h-full w-full text-foreground">
      <SettingsSidebar
        activeSection={activeSection}
        showScreenSnap={showScreenSnap}
        onSelectSection={setActiveSection}
        onBack={closeSettings}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <div
          aria-hidden="true"
          className="h-[var(--workspace-gutter)] shrink-0 [app-region:drag]"
        />

        <div className="workspace-panel min-h-0 flex-1 overflow-y-auto px-8 pt-4 pb-6">
          <div className="mx-auto max-w-[740px] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-150">
            {activeSection === 'appearance' ? (
              <GeneralSettingsSection
                appearance={appearance}
                language={language}
                onChangeLanguage={(next) => void setLanguage(next)}
              />
            ) : activeSection === 'notifications' ? (
              <NotificationsSettingsSection />
            ) : activeSection === 'privacy' ? (
              <PrivacySettingsSection />
            ) : activeSection === 'chief' ? (
              <ChiefSettingsSection />
            ) : activeSection === 'engines' ? (
              <EnginesSettingsSection />
            ) : activeSection === 'agentAccounts' ? (
              <AgentAccountsSettingsSection />
            ) : activeSection === 'skills' ? (
              <SkillsSettingsSection />
            ) : activeSection === 'growth' ? (
              <GrowthSettingsSection />
            ) : activeSection === 'externalSessions' ? (
              <ExternalSessionsSettingsSection />
            ) : activeSection === 'archivedProjects' ? (
              <ArchivedProjectsSection />
            ) : activeSection === 'archivedAgents' ? (
              <ArchivedAgentsSettingsSection />
            ) : activeSection === 'browser' ? (
              <BrowserSettingsSection />
            ) : activeSection === 'connectors' ? (
              <ConnectorsSettingsSection />
            ) : activeSection === 'screenSnap' ? (
              snap ? (
                <ScreenSnapSettingsSection value={snap} onChange={setSnap} />
              ) : (
                <p role="status" className="text-sm text-muted-foreground">
                  {t('common.loading')}
                </p>
              )
            ) : (
              <AboutSettingsSection />
            )}
          </div>
        </div>
        <AppStatusBar />
      </main>
    </div>
  )
}
