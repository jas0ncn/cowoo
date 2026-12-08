import type { ExternalSessionProjectGroup } from '@cowoo/shared'
import { ChevronDown, ChevronRight, ChevronUp, LoaderCircle } from 'lucide-react'
import { memo, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ExternalGroupTierIcon } from './ExternalGroupTierIcon'
import { SidebarExternalSessionItem } from './SidebarExternalSessionItem'

const PREVIEW_LIMIT = 6

function kindLabel(
  kind: ExternalSessionProjectGroup['kind'],
  t: (key: string, fallback: string) => string
) {
  if (kind === 'cowoo_project') return t('externalSessions.groupKindCowooProject', 'Cowoo Project')
  if (kind === 'git_repo') return t('externalSessions.groupKindGitRepo', 'Git Repository')
  if (kind === 'directory') return t('externalSessions.groupKindDirectory', 'Local Folder')
  return t('externalSessions.ungrouped', 'Ungrouped')
}

export const SidebarExternalSessionGroupItem = memo(function SidebarExternalSessionGroupItem({
  group,
  groupIndex,
  expanded,
  expandedAll,
  hasActiveSession,
  activeSessionKey,
  locateSessionKey,
  className
}: {
  readonly group: ExternalSessionProjectGroup
  readonly groupIndex: number
  readonly expanded: boolean
  readonly expandedAll: boolean
  readonly hasActiveSession: boolean
  readonly activeSessionKey: string | null
  readonly locateSessionKey: string | null
  readonly className?: string
}) {
  const { t } = useTranslation()
  const listId = useId()
  const compact = useUiShellStore((s) => s.compactSidebar)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const loading = useExternalSessionsStore((s) => s.loadingGroupIds.has(group.id))
  const toggle = useExternalSessionsStore((s) => s.toggleProjectGroup)
  const expandAll = useExternalSessionsStore((s) => s.expandGroupAllSessions)
  const collapseAll = useExternalSessionsStore((s) => s.collapseGroupAllSessions)
  const label =
    group.kind === 'ungrouped' ? t('externalSessions.ungrouped', 'Ungrouped') : group.label
  const visible =
    expandedAll || group.sessions.length <= PREVIEW_LIMIT
      ? group.sessions
      : group.sessions.slice(0, PREVIEW_LIMIT)
  const canExpandAll = group.total > PREVIEW_LIMIT || group.hasMore
  const paths = group.paths.length > 0 ? group.paths : group.canonicalPath ? [group.canonicalPath] : []
  const pathPreview = paths.slice(0, 3)
  const morePaths = Math.max(0, paths.length - pathPreview.length)

  return (
    <li className={cn('space-y-0.5', className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => toggle(group.id, groupIndex)}
            className={cn(
              'group flex w-full items-center gap-1.5 rounded-lg px-1.5 transition hover:bg-sidebar-accent/50',
              compact ? 'h-6.5' : 'h-7'
            )}
          >
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out',
                expanded && 'rotate-90'
              )}
            />
            <ExternalGroupTierIcon
              kind={group.kind}
              pathMissing={group.pathMissing}
              className="size-3.5"
            />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
              <span
                className={cn(
                  'max-w-[65%] shrink-0 truncate text-[13px]',
                  hasActiveSession
                    ? 'font-semibold text-foreground'
                    : group.kind === 'ungrouped'
                      ? 'font-medium text-muted-foreground'
                      : 'font-medium text-sidebar-foreground'
                )}
              >
                {label}
              </span>
              {group.disambiguator && (
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] font-normal text-muted-foreground/75">
                  {group.disambiguator}
                </span>
              )}
            </span>
            {!expanded && hasActiveSession && (
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-brand-text" />
            )}
            <span className="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground/75">
              {group.total}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-64 space-y-0.5">
          <p>
            {label} · {kindLabel(group.kind, t)}
          </p>
          {group.kind === 'ungrouped' ? (
            <p className="text-muted-foreground">
              {t(
                'externalSessions.ungroupedDescription',
                'External sessions without a valid workspace path'
              )}
            </p>
          ) : (
            <>
              {pathPreview.map((path) => (
                <p key={path} className="font-mono text-[11px] text-muted-foreground">
                  {path}
                </p>
              ))}
              {morePaths > 0 && (
                <p className="text-muted-foreground">
                  {t('externalSessions.groupMorePaths', '+{{count}} more', { count: morePaths })}
                </p>
              )}
              {group.pathMissing && (
                <p className="text-muted-foreground">
                  {t(
                    'externalSessions.groupPathMissing',
                    'Directory no longer exists on disk'
                  )}
                </p>
              )}
            </>
          )}
        </TooltipContent>
      </Tooltip>

      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
      >
        <div className="overflow-hidden" inert={!expanded}>
          <div
            id={listId}
            className="ml-2.5 space-y-0.5 border-l border-border/60 py-0.5 pl-1.5"
          >
            <ul className="space-y-0.5">
              {visible.map((session) => (
                <SidebarExternalSessionItem
                  key={session.sessionKey}
                  session={session}
                  compact={compact}
                  active={activeSessionKey === session.sessionKey}
                  autoScrollActive={locateSessionKey === session.sessionKey}
                />
              ))}
            </ul>
            {canExpandAll && (
              <Button
                variant="ghost-sidebar"
                size="xs"
                className="w-full justify-start pl-2 text-muted-foreground/75"
                disabled={loading}
                onClick={() => {
                  if (!daemon) return
                  if (expandedAll) collapseAll(group.id)
                  else void expandAll(daemon, group.id)
                }}
              >
                {loading ? (
                  <LoaderCircle className="size-3 animate-spin" />
                ) : expandedAll ? (
                  <ChevronUp className="size-3.5" />
                ) : (
                  <ChevronDown className="size-3.5" />
                )}
                {loading
                  ? t('common.loading', 'Loading…')
                  : expandedAll
                    ? t('externalSessions.collapseGroupList', 'Show less')
                    : t('externalSessions.showAllInGroup', 'Show all ({{count}})', {
                        count: group.total
                      })}
              </Button>
            )}
          </div>
        </div>
      </div>
    </li>
  )
})
