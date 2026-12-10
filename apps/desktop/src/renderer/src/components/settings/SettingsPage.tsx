import type { DocumentAppearance } from '@/app-shell/use-document-theme'
import { useEffect } from 'react'
import { useUiShellStore } from '@/state/ui-shell-store'
import { ArchivedProjectsSection } from './ArchivedProjectsSection'
import { ArchivedAgentsSettingsSection } from './ArchivedAgentsSettingsSection'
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
import { SettingsSidebar } from './SettingsSidebar'
import { SkillsSettingsSection } from './SkillsSettingsSection'

export function SettingsPage({ appearance }: { appearance: DocumentAppearance }) {
  const closeSettings = useUiShellStore((s) => s.closeSettings)
  const language = useUiShellStore((s) => s.language)
  const setLanguage = useUiShellStore((s) => s.setLanguage)
  const activeSection = useUiShellStore((s) => s.settingsSection)
  const setActiveSection = useUiShellStore((s) => s.selectSettingsSection)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !useUiShellStore.getState().welcomeOpen
      ) {
        closeSettings()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [closeSettings])

  return (
    <div className="flex h-full w-full overflow-hidden text-foreground">
      <SettingsSidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onBack={closeSettings}
      />

      <main className="flex min-w-0 flex-1 flex-col bg-background">
        <div aria-hidden="true" className="titlebar-drag shrink-0" />

        <div className="flex-1 overflow-y-auto px-8 py-6">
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
            ) : (
              <AboutSettingsSection />
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
