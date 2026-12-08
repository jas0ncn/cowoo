import { Inbox, SearchX } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SidebarExternalSessionControls } from './SidebarExternalSessionControls'
import { SidebarExternalSessionGroupList } from './SidebarExternalSessionGroupList'
import { SidebarExternalSessionItem } from './SidebarExternalSessionItem'

export const SidebarExternalSessionSection = memo(function SidebarExternalSessionSection() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const isChatView = useUiShellStore((s) => s.workspaceView === 'chat')
  const compact = useUiShellStore((s) => s.compactSidebar)
  const viewMode = useExternalSessionsStore((s) => s.viewMode)
  const grouped = useExternalSessionsStore((s) => s.groupedSessions)
  const flat = useExternalSessionsStore((s) => s.externalSessions)
  const loading = useExternalSessionsStore((s) => s.externalLoading)
  const query = useExternalSessionsStore((s) => s.externalQuery)
  const selectedGroup = useExternalSessionsStore((s) => s.selectedGroup)
  const availableGroups = useExternalSessionsStore((s) => s.availableGroups)
  const activeExternal = useExternalSessionsStore((s) => s.activeExternalSession)
  const setSelectedGroup = useExternalSessionsStore((s) => s.setSelectedGroup)
  const loadSessions = useExternalSessionsStore((s) => s.loadExternalSessions)
  const loadMore = useExternalSessionsStore((s) => s.loadMoreExternalSessions)
  const resetFilters = useExternalSessionsStore((s) => s.resetExternalFilters)
  const mountedRef = useRef(false)
  const prevQueryRef = useRef(query)

  useEffect(() => {
    if (!daemon) return
    if (!mountedRef.current) {
      mountedRef.current = true
      prevQueryRef.current = query
      void loadSessions(daemon, { group: selectedGroup, query, refresh: true, reuse: true })
      return
    }
    if (query !== prevQueryRef.current) {
      prevQueryRef.current = query
      const timer = window.setTimeout(() => {
        void loadSessions(daemon, { group: selectedGroup, query })
      }, 150)
      return () => window.clearTimeout(timer)
    }
    void loadSessions(daemon, { group: selectedGroup, query })
  }, [daemon, selectedGroup, query, viewMode, loadSessions])

  const sessions = flat?.sessions ?? []
  const filterGroups =
    availableGroups.length > 0 ? availableGroups : (flat?.groups.map((g) => g.group) ?? [])
  const hasFilters = query.trim().length > 0 || selectedGroup !== 'all'
  const projectEmpty =
    viewMode === 'by_project' &&
    !loading &&
    grouped != null &&
    grouped.groups.length === 0 &&
    !grouped.ungrouped
  const timeEmpty = viewMode === 'by_time' && !loading && sessions.length === 0
  const isEmpty = projectEmpty || timeEmpty

  return (
    <section className="space-y-2">
      <SidebarExternalSessionControls
        filterGroups={filterGroups}
        selectedGroup={selectedGroup}
        onSelectGroup={(next) => {
          if (next !== selectedGroup) setSelectedGroup(next)
        }}
      />

      {loading ? (
        <div role="status" aria-busy="true" className="space-y-3 px-1 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-1.5">
              <div className="h-5 rounded-md bg-muted/60 motion-safe:animate-pulse" />
              <div className="ml-4 h-4 rounded-md bg-muted/60 motion-safe:animate-pulse" />
              <div className="ml-4 h-4 w-4/5 rounded-md bg-muted/60 motion-safe:animate-pulse" />
            </div>
          ))}
        </div>
      ) : isEmpty ? (
        <div className="flex flex-col items-center gap-2 px-2 py-6 text-center">
          {hasFilters ? (
            <>
              <SearchX className="size-5 text-muted-foreground/50" />
              <p className="text-xs text-muted-foreground">
                {t('externalSessions.emptyFiltered', 'No matching external sessions.')}
              </p>
              <Button variant="outline" size="xs" onClick={() => resetFilters()}>
                {t('externalSessions.resetFilters', 'Clear filters')}
              </Button>
            </>
          ) : (
            <>
              <Inbox className="size-5 text-muted-foreground/50" />
              <p className="text-xs text-muted-foreground">
                {t('externalSessions.emptyGlobal', 'No external sessions found.')}
              </p>
              <Button
                variant="link"
                size="xs"
                onClick={() => openSettings('externalSessions')}
              >
                {t('externalSessions.manageSources', 'Manage sources in Settings')}
              </Button>
            </>
          )}
        </div>
      ) : viewMode === 'by_project' ? (
        <SidebarExternalSessionGroupList />
      ) : (
        <ul className="space-y-0.5">
          {sessions.map((session) => (
            <SidebarExternalSessionItem
              key={session.sessionKey}
              session={session}
              compact={compact}
              showProjectSubtitle
              active={
                isChatView &&
                activeExternal?.source === session.source &&
                activeExternal?.sessionId === session.sessionId
              }
            />
          ))}
          {flat?.hasMore && daemon && (
            <li>
              <button
                type="button"
                onClick={() => void loadMore(daemon)}
                className="w-full rounded-lg px-2 py-1.5 text-center text-xs text-muted-foreground transition hover:bg-sidebar-accent hover:text-foreground"
              >
                {t('externalSessions.loadMore', 'Load more…')}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
})
