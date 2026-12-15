import { useDeferredValue, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { LeftSidebarSeparator } from '@/app-shell/LeftSidebarSeparator'
import { useSidebarResize } from '@/app-shell/use-sidebar-resize'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SidebarExternalSessionSection } from './SidebarExternalSessionSection'
import { SidebarFooter } from './SidebarFooter'
import { SidebarHeader } from './SidebarHeader'
import { SidebarProjectTree } from './SidebarProjectTree'

interface WorkspaceSidebarProps {
  readonly open: boolean
}

export function WorkspaceSidebar({ open }: WorkspaceSidebarProps) {
  const { t } = useTranslation()
  const sidebar = useSidebarResize()
  const { width, isResizing } = sidebar
  const setSidebarOpen = useUiShellStore((s) => s.setSidebarOpen)
  const sidebarTab = useUiShellStore((s) => s.sidebarTab)
  const contentTab = useDeferredValue(sidebarTab)
  const setSidebarTab = useUiShellStore((s) => s.setSidebarTab)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const bootstrapped = useWorkspaceStore((s) => s.bootstrapped && !s.connectionError)

  useEffect(() => {
    if (!daemon || !bootstrapped || !open || sidebarTab !== 'projects') return
    const idle = window.requestIdleCallback(
      () => {
        const sessions = useExternalSessionsStore.getState()
        if (!sessions.externalSessions && !sessions.externalLoading) {
          void sessions.loadExternalSessions(daemon, { refresh: true, reuse: true })
        }
      },
      { timeout: 1500 }
    )
    return () => window.cancelIdleCallback(idle)
  }, [daemon, bootstrapped, open, sidebarTab])

  return (
    <aside
      aria-hidden={!open}
      style={{ width: open ? width : 0 }}
      className={cn(
        'workspace-sidebar window-sidebar relative flex shrink-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground',
        open ? 'border-r border-border opacity-100' : 'pointer-events-none border-r-0 opacity-0',
        !isResizing && 'transition-[width,opacity] duration-200 ease-out'
      )}
    >
      <div style={{ width }} className="flex h-full shrink-0 flex-col">
        <SidebarHeader onCollapse={() => setSidebarOpen(false)} />

        <div className="shrink-0 space-y-3 px-2.5 pt-2 pb-2">
          <div
            role="tablist"
            aria-label={t('sidebar.projects', 'Projects')}
            className="grid grid-cols-2 rounded-lg bg-sidebar-accent p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'projects'}
              onClick={() => setSidebarTab('projects')}
              className={cn(
                'truncate rounded-md px-2 py-1.5 text-[13px] font-medium transition',
                sidebarTab === 'projects'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('sidebar.projects', 'Projects')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'external'}
              onClick={() => setSidebarTab('external')}
              className={cn(
                'truncate rounded-md px-2 py-1.5 text-[13px] font-medium transition',
                sidebarTab === 'external'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('externalSessions.sidebarTitle', 'External Sessions')}
            </button>
          </div>
          <Separator />
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 py-2">
          {contentTab !== sidebarTab ? (
            <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
              {t('common.loading', 'Loading…')}
            </p>
          ) : contentTab === 'projects' ? (
            <SidebarProjectTree />
          ) : (
            <SidebarExternalSessionSection />
          )}
        </div>

        <SidebarFooter />
      </div>

      {open && <LeftSidebarSeparator {...sidebar} />}
    </aside>
  )
}
