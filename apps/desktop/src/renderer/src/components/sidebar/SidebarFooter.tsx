import { Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useUiShellStore } from '@/state/ui-shell-store'
import { SidebarUpdateBanner } from './SidebarUpdateBanner'

export function SidebarFooter() {
  const { t } = useTranslation()
  const openSettings = useUiShellStore((s) => s.openSettings)

  return (
    <footer className="p-2">
      <SidebarUpdateBanner />
      <button
        type="button"
        onClick={() => openSettings()}
        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-sidebar-foreground transition hover:bg-sidebar-accent hover:text-foreground"
      >
        <span className="inline-flex items-center gap-2">
          <Settings className="size-4 shrink-0" />
          <span>{t('sidebar.settings', 'Settings')}</span>
        </span>
        <kbd className="font-sans text-[11px] opacity-65">⌘,</kbd>
      </button>
    </footer>
  )
}
