import { List, ListTree, Pin, PinOff, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { ChangesGroupMode } from './git-agent-groups'

export function FloatingGitChangesHeader({
  hasStatus,
  totalFiles,
  repoCount,
  groupMode,
  treeMode,
  loading,
  pinned,
  canPin,
  onChangeGroupMode,
  onToggleTreeMode,
  onRefresh,
  onTogglePin
}: {
  readonly hasStatus: boolean
  readonly totalFiles: number
  readonly repoCount: number
  readonly groupMode: ChangesGroupMode
  readonly treeMode: boolean
  readonly loading: boolean
  readonly pinned: boolean
  readonly canPin: boolean
  onChangeGroupMode(mode: ChangesGroupMode): void
  onToggleTreeMode(): void
  onRefresh(): void
  onTogglePin(): void
}) {
  const { t } = useTranslation()
  return (
    <div className="shrink-0 border-b border-border">
      <div className="flex h-[30px] items-center justify-between px-2 text-xs text-muted-foreground">
        <span className="truncate font-medium text-foreground">
          {t('diff.title', 'Git Changes')}
          {hasStatus && (
            <span className="ml-1 font-normal text-muted-foreground">
              ({totalFiles}
              {repoCount > 1
                ? ` · ${t('diff.repoCount', { count: repoCount, defaultValue: '{{count}} repos' })}`
                : ''}
              )
            </span>
          )}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost"
            title={
              treeMode ? t('diff.viewFlat', 'View as list') : t('diff.viewTree', 'View as tree')
            }
            aria-label={
              treeMode ? t('diff.viewFlat', 'View as list') : t('diff.viewTree', 'View as tree')
            }
            onClick={onToggleTreeMode}
          >
            {treeMode ? <List className="size-3.5" /> : <ListTree className="size-3.5" />}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={loading}
            title={t('diff.refresh', 'Refresh diff')}
            aria-label={t('diff.refresh', 'Refresh diff')}
            onClick={onRefresh}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!canPin && !pinned}
            title={
              !canPin && !pinned
                ? t('diff.pinNeedsWider', 'Widen sidebar to pin changes')
                : t(pinned ? 'diff.unpin' : 'diff.pin', pinned ? 'Unpin changes' : 'Pin changes')
            }
            aria-label={
              !canPin && !pinned
                ? t('diff.pinNeedsWider', 'Widen sidebar to pin changes')
                : t(pinned ? 'diff.unpin' : 'diff.pin', pinned ? 'Unpin changes' : 'Pin changes')
            }
            aria-pressed={pinned}
            onClick={onTogglePin}
          >
            {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          </Button>
        </div>
      </div>

      {hasStatus && totalFiles > 0 && (
        <div className="px-2 pb-1.5">
          <div className="grid grid-cols-2 rounded-md border border-border/80 bg-muted/40 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeGroupMode('repo')}
              className={cn(
                'rounded-sm px-2 py-0.5 font-medium transition-colors',
                groupMode === 'repo'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('diff.groupByRepo', 'By Repo')}
            </button>
            <button
              type="button"
              onClick={() => onChangeGroupMode('agent')}
              className={cn(
                'rounded-sm px-2 py-0.5 font-medium transition-colors',
                groupMode === 'agent'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('diff.groupByAgent', 'By Agent')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
