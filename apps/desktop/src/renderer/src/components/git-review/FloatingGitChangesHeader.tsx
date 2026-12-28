import { List, ListTree, Pin, PinOff, RefreshCw, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { WorkspaceDrawerSegmentedTabs } from '@/components/ui/workspace-drawer-segmented-tabs'
import { cn } from '@/lib/class-names'
import type { ChangesGroupMode } from './git-agent-groups'
import type { GitHistorySubView } from './GitHistoryPanel'

export type GitChangesTopMode = 'working' | 'history'

export function FloatingGitChangesHeader({
  hasStatus,
  totalFiles,
  totalRepos,
  topMode,
  historySubView,
  commitSearchOpen,
  groupMode,
  treeMode,
  loading,
  pinned,
  canPin,
  onChangeTopMode,
  onToggleCommitSearch,
  onChangeGroupMode,
  onToggleTreeMode,
  onRefresh,
  onTogglePin
}: {
  readonly hasStatus: boolean
  readonly totalFiles: number
  readonly totalRepos: number
  readonly topMode: GitChangesTopMode
  readonly historySubView: GitHistorySubView
  readonly commitSearchOpen: boolean
  readonly groupMode: ChangesGroupMode
  readonly treeMode: boolean
  readonly loading: boolean
  readonly pinned: boolean
  readonly canPin: boolean
  onChangeTopMode(mode: GitChangesTopMode): void
  onToggleCommitSearch(): void
  onChangeGroupMode(mode: ChangesGroupMode): void
  onToggleTreeMode(): void
  onRefresh(): void
  onTogglePin(): void
}) {
  const { t } = useTranslation()
  const showDualTabs = !hasStatus || totalRepos > 0
  const showSearchBtn = topMode === 'history' && historySubView === 'commits'
  const showTreeBtn =
    topMode === 'working' || (topMode === 'history' && historySubView === 'detail')
  const treeModeLabel = treeMode
    ? t('diff.viewFlat', 'View as list')
    : t('diff.viewTree', 'View as tree')
  const pinLabel =
    !canPin && !pinned
      ? t('diff.pinNeedsWider', 'Widen sidebar to pin changes')
      : t(pinned ? 'diff.unpin' : 'diff.pin', pinned ? 'Unpin changes' : 'Pin changes')

  return (
    <div className="shrink-0 border-b border-border">
      <div className="flex h-9 items-center justify-between gap-2 px-2.5">
        {showDualTabs ? (
          <div
            role="tablist"
            aria-label={t('diff.title', 'Git Changes')}
            className="flex h-9 min-w-0 items-stretch gap-3.5"
          >
            {(
              [
                {
                  id: 'working' as const,
                  label: t('diff.topTabWorking', 'Changes'),
                  count: totalFiles > 0 ? totalFiles : null
                },
                {
                  id: 'history' as const,
                  label: t('diff.topTabHistory', 'History'),
                  count: null
                }
              ] as const
            ).map((tab) => {
              const active = topMode === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-git-top-mode={tab.id}
                  onClick={() => onChangeTopMode(tab.id)}
                  className={cn(
                    'relative inline-flex items-center gap-1 px-px text-xs whitespace-nowrap transition-colors',
                    active
                      ? 'font-semibold text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:rounded-t-xs after:bg-primary'
                      : 'font-medium text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.count !== null && (
                    <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                      {tab.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              {t('diff.title', 'Git Changes')}
            </span>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          {showSearchBtn && (
            <Button
              size="icon-sm"
              variant="ghost"
              data-active={commitSearchOpen}
              aria-pressed={commitSearchOpen}
              className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
              title={t('diff.searchCommits', 'Search commits')}
              aria-label={t('diff.searchCommits', 'Search commits')}
              onClick={onToggleCommitSearch}
            >
              <Search className="size-3.5" />
            </Button>
          )}
          {showTreeBtn && (
            <Button
              size="icon-sm"
              variant="ghost"
              title={treeModeLabel}
              aria-label={treeModeLabel}
              onClick={onToggleTreeMode}
            >
              {treeMode ? <List className="size-3.5" /> : <ListTree className="size-3.5" />}
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={loading}
            title={t('diff.refresh', 'Refresh diff')}
            aria-label={t('diff.refresh', 'Refresh diff')}
            onClick={onRefresh}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!canPin && !pinned}
            data-active={pinned}
            className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
            title={pinLabel}
            aria-label={pinLabel}
            aria-pressed={pinned}
            onClick={onTogglePin}
          >
            {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          </Button>
        </div>
      </div>

      {topMode === 'working' && hasStatus && totalFiles > 0 && (
        <div className="pt-2">
          <WorkspaceDrawerSegmentedTabs
            value={groupMode}
            ariaLabel={t('diff.title', 'Git Changes')}
            options={[
              { id: 'agent', label: t('diff.groupByAgent', 'Members') },
              { id: 'repo', label: t('diff.groupByRepo', 'Repos') }
            ]}
            onChange={onChangeGroupMode}
          />
        </div>
      )}
    </div>
  )
}
