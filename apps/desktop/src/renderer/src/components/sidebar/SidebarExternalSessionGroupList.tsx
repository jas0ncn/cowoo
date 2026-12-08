import { LoaderCircle } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { resolveGroupExpanded } from '@/state/external-sessions-prefs'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SidebarExternalSessionGroupItem } from './SidebarExternalSessionGroupItem'

export const SidebarExternalSessionGroupList = memo(function SidebarExternalSessionGroupList() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const compact = useUiShellStore((s) => s.compactSidebar)
  const isChatView = useUiShellStore((s) => s.workspaceView === 'chat')
  const grouped = useExternalSessionsStore((s) => s.groupedSessions)
  const query = useExternalSessionsStore((s) => s.externalQuery)
  const persisted = useExternalSessionsStore((s) => s.persistedGroupExpanded)
  const searchOverrides = useExternalSessionsStore((s) => s.searchGroupOverrides)
  const expandedAll = useExternalSessionsStore((s) => s.expandedAllGroupIds)
  const searchExpandedAll = useExternalSessionsStore((s) => s.searchExpandedAllGroupIds)
  const loadingMore = useExternalSessionsStore((s) => s.loadingMoreGroups)
  const active = useExternalSessionsStore((s) => s.activeExternalSession)
  const ensureExpanded = useExternalSessionsStore((s) => s.ensureActiveGroupExpanded)
  const expandAll = useExternalSessionsStore((s) => s.expandGroupAllSessions)
  const loadMore = useExternalSessionsStore((s) => s.loadMoreProjectGroups)
  const lastLocatedRef = useRef<string | null>(null)
  const activeKey = isChatView && active ? `${active.source}:${active.sessionId}` : null
  const isSearching = query.trim().length > 0
  const expandAllSet = isSearching ? searchExpandedAll : expandedAll

  useEffect(() => {
    lastLocatedRef.current = null
  }, [])

  useEffect(() => {
    if (!activeKey || !grouped || !daemon) return
    if (activeKey === lastLocatedRef.current) return
    lastLocatedRef.current = activeKey
    const targetId =
      grouped.activeGroupId ??
      grouped.groups.find((g) => g.sessions.some((s) => s.sessionKey === activeKey))?.id ??
      (grouped.ungrouped?.sessions.some((s) => s.sessionKey === activeKey)
        ? grouped.ungrouped.id
        : null)
    if (!targetId) return
    ensureExpanded(targetId)
    const group =
      grouped.groups.find((g) => g.id === targetId) ??
      (grouped.ungrouped?.id === targetId ? grouped.ungrouped : null)
    if (!group) return
    const inPreview = group.sessions.slice(0, 6).some((s) => s.sessionKey === activeKey)
    if (!inPreview) void expandAll(daemon, targetId)
  }, [activeKey, grouped, daemon, ensureExpanded, expandAll])

  if (!grouped) return null
  const regular = grouped.groups
  const ungrouped = grouped.ungrouped

  const items = [
    ...regular.map((group, index) => ({ group, index, separated: false })),
    ...(ungrouped
      ? [{ group: ungrouped, index: -1, separated: regular.length > 0 }]
      : [])
  ]

  return (
    <div className={cn(compact ? 'space-y-0.5' : 'space-y-1.5')}>
      <ul className={cn(compact ? 'space-y-0.5' : 'space-y-1.5')}>
        {items.map(({ group, index, separated }) => {
          const expanded = resolveGroupExpanded({
            groupId: group.id,
            groupIndex: index,
            regularGroupCount: regular.length,
            hasUngrouped: ungrouped != null,
            isSearching,
            persisted,
            searchOverrides
          })
          const hasActive =
            Boolean(activeKey) &&
            (grouped.activeGroupId === group.id ||
              group.sessions.some((s) => s.sessionKey === activeKey))
          return (
            <SidebarExternalSessionGroupItem
              key={group.id}
              group={group}
              groupIndex={index}
              expanded={expanded}
              expandedAll={expandAllSet.has(group.id)}
              hasActiveSession={hasActive}
              activeSessionKey={activeKey}
              locateSessionKey={activeKey}
              className={separated ? 'mt-1.5 border-t border-border/60 pt-1.5' : undefined}
            />
          )
        })}
      </ul>
      {grouped.hasMoreGroups && daemon && (
        <Button
          variant="ghost-sidebar"
          size="xs"
          className="w-full justify-center text-muted-foreground/80"
          disabled={loadingMore}
          onClick={() => void loadMore(daemon)}
        >
          {loadingMore && <LoaderCircle className="size-3 animate-spin" />}
          <span className="truncate">
            {grouped.remainingRegularGroups > 0
              ? t(
                  'externalSessions.loadMoreProjectsRemaining',
                  'Load more projects ({{count}} more)…',
                  { count: grouped.remainingRegularGroups }
                )
              : t('externalSessions.loadMoreProjects', 'Load more projects…')}
          </span>
        </Button>
      )}
    </div>
  )
})
