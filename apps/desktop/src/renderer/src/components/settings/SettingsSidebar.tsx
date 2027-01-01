import { LeftSidebarSeparator } from '@/app-shell/LeftSidebarSeparator'
import { useSidebarResize } from '@/app-shell/use-sidebar-resize'
import {
  Archive,
  ArrowLeft,
  Bell,
  Compass,
  Cpu,
  Globe,
  History,
  Info,
  Palette,
  Plug,
  ScanLine,
  Shield,
  Sparkles,
  Sprout,
  UserCheck
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useEffect, useRef } from 'react'
import { WooAvatar } from '@/components/woo/WooAvatar'
import { Button } from '@/components/ui/button'
import { SectionLabel } from '@/components/ui/section-label'
import { cn } from '@/lib/class-names'
import { selectHasConnectedConnector, useConnectorsStore } from '@/state/connectors-store'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useTelegramConnectorsStore } from '@/state/telegram-connectors-store'
import type { SettingsSectionId } from '@/state/ui-shell-store'

interface SettingsSidebarProps {
  readonly activeSection: SettingsSectionId
  readonly showScreenSnap: boolean
  onSelectSection(section: SettingsSectionId): void
  onBack(): void
}

interface NavItem {
  readonly id: SettingsSectionId
  readonly label: string
  readonly icon: typeof Cpu
  readonly badge?: string
  readonly statusDot?: boolean
  readonly avatar?: boolean
}

export function SettingsSidebar({
  activeSection,
  showScreenSnap,
  onSelectSection,
  onBack
}: SettingsSidebarProps) {
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [activeSection, showScreenSnap])

  const sidebar = useSidebarResize()
  const { t } = useTranslation()
  const installedCount = useEngineSettingsStore(
    (s) => s.engines.filter((engine) => engine.available).length
  )
  const hasConnectedConnector = useConnectorsStore(selectHasConnectedConnector)
  const hasConnectedTelegram = useTelegramConnectorsStore(
    (state) =>
      state.live &&
      (state.overview?.bots.some((bot) => bot.enabled && bot.status === 'connected') ?? false)
  )

  const generalItems: readonly NavItem[] = [
    { id: 'appearance', label: t('settings.appearance', 'Appearance'), icon: Palette },
    {
      id: 'notifications',
      label: t('settings.notificationsNav', 'Notifications'),
      icon: Bell
    }
  ]

  const workspaceItems: readonly NavItem[] = [
    { id: 'woo', label: t('woo.settingsTitle', 'Woo'), icon: Compass, avatar: true },
    {
      id: 'engines',
      label: t('settings.agentsClisNav', 'Agent Engines'),
      icon: Cpu,
      badge: installedCount > 0 ? String(installedCount) : undefined
    },
    {
      id: 'agentAccounts',
      label: t('settings.agentAccountsNav', 'Agent Accounts'),
      icon: UserCheck
    },
    {
      id: 'skills',
      label: t('settings.skillsNav', 'Skills'),
      icon: Sparkles
    },
    {
      id: 'growth',
      label: t('growth.settingsTitle', 'Compounding Growth'),
      icon: Sprout
    },
    {
      id: 'externalSessions',
      label: t('settings.externalSessionsNav', 'External Sessions'),
      icon: History
    },
    { id: 'archivedProjects', label: t('project.archivedProjects'), icon: Archive },
    { id: 'archivedAgents', label: t('settings.archivedAgents', 'Archived Agents'), icon: Archive }
  ]

  const integrationItems: readonly NavItem[] = [
    { id: 'browser', label: t('settings.browserNav', 'Browser'), icon: Globe },
    {
      id: 'connectors',
      label: t('settings.connectorsNav', 'Connectors'),
      icon: Plug,
      statusDot: hasConnectedConnector || hasConnectedTelegram
    }
  ]

  const privacyItem: NavItem = {
    id: 'privacy',
    label: t('settings.privacyDiagnostics', 'Privacy & Diagnostics'),
    icon: Shield
  }

  const aboutItem: NavItem = {
    id: 'about',
    label: t('settings.about', 'About'),
    icon: Info
  }

  function renderNavButton({ id, label, icon: Icon, badge, statusDot, avatar }: NavItem) {
    return (
      <button
        key={id}
        ref={activeSection === id ? selected : undefined}
        aria-current={activeSection === id ? 'page' : undefined}
        type="button"
        onClick={() => onSelectSection(id)}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13.5px] transition',
          activeSection === id
            ? 'bg-brand-soft font-semibold text-brand-text'
            : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground'
        )}
      >
        <span className="inline-flex min-w-0 items-center gap-2.5">
          <span className="grid size-5 shrink-0 place-items-center">
            {avatar ? <WooAvatar still className="size-5" /> : <Icon className="size-4" />}
          </span>
          <span className="truncate">{label}</span>
        </span>
        {badge ? (
          <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
            {badge}
          </span>
        ) : statusDot ? (
          <span className="size-2 shrink-0 rounded-full bg-status-ready" />
        ) : null}
      </button>
    )
  }

  return (
    <aside
      style={{ width: sidebar.width }}
      className="window-sidebar relative flex shrink-0 flex-col text-sidebar-foreground"
    >
      <div className="titlebar-drag flex items-center pr-2">
        <div className="traffic-light-pad" />
      </div>

      <div className="px-3 pb-2">
        <Button
          variant="ghost-sidebar"
          size="sm"
          onClick={onBack}
          className="h-8 w-full justify-start gap-2 rounded-lg px-2.5 text-[13px] font-medium text-sidebar-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          <span>{t('settings.backToWorkspace', 'Back to app')}</span>
        </Button>
      </div>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-2">
        <div className="px-2.5 pt-1 pb-1">
          <SectionLabel>{t('settings.general', 'General')}</SectionLabel>
        </div>
        {generalItems.map(renderNavButton)}

        <div className="px-2.5 pt-4 pb-1">
          <SectionLabel>{t('settings.workspaceGroup', 'Workspace')}</SectionLabel>
        </div>
        {workspaceItems.map(renderNavButton)}

        <div className="px-2.5 pt-4 pb-1">
          <SectionLabel>{t('settings.integrationsGroup', 'Integrations')}</SectionLabel>
        </div>
        {integrationItems.map(renderNavButton)}
        {showScreenSnap &&
          renderNavButton({
            id: 'screenSnap',
            label: t('screenSnap.title'),
            icon: ScanLine
          })}

        <div className="h-3" />
        {renderNavButton(privacyItem)}
        {renderNavButton(aboutItem)}
      </nav>
      <LeftSidebarSeparator {...sidebar} />
    </aside>
  )
}
