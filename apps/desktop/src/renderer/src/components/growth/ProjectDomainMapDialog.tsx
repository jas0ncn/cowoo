import { AlertTriangle, CheckCircle2, Map as MapIcon, RefreshCw, Save, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { useWorkspaceStore } from '@/state/workspace-store'
import { findLeadAgent, isDomainMapStale, triggerLeadLearn } from './growth-helpers'
import { useProjectDomainMap } from './use-project-domain-map'

interface ProjectDomainMapDialogProps {
  readonly projectId: string | null
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onRefreshViaLearn?: (projectId: string) => void
}

export function ProjectDomainMapDialog({
  projectId,
  open,
  onOpenChange,
  onRefreshViaLearn
}: ProjectDomainMapDialogProps) {
  const { t } = useTranslation()
  const projects = useWorkspaceStore((s) => s.projects)
  const agentsByProject = useWorkspaceStore((s) => s.agentsByProject)
  const mapState = useProjectDomainMap(projectId, open)
  const [refreshingLearn, setRefreshingLearn] = useState(false)

  const project = projectId ? (projects.find((item) => item.id === projectId) ?? null) : null
  const lead = projectId ? findLeadAgent(agentsByProject, projects, projectId) : null
  const freshness = mapState.freshness
  const stale = isDomainMapStale(freshness)
  const leadName = lead?.name ?? 'Lead'

  const handleRefreshLearn = async () => {
    if (!projectId) return
    if (onRefreshViaLearn) {
      onOpenChange(false)
      onRefreshViaLearn(projectId)
      return
    }
    if (!mapState.daemon || refreshingLearn) return
    setRefreshingLearn(true)
    try {
      await triggerLeadLearn(mapState.daemon, projectId)
      onOpenChange(false)
    } catch (err) {
      mapState.setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRefreshingLearn(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        className="flex h-[min(44rem,calc(100dvh-3rem))] w-[min(52rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden p-0"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <MapIcon className="size-4 shrink-0 text-brand-text" aria-hidden="true" />
              <DialogTitle className="font-mono text-sm">DOMAIN_MAP.md</DialogTitle>
              {project && (
                <span className="truncate text-xs text-muted-foreground">· {project.name}</span>
              )}
              {freshness && (
                <Badge
                  variant={stale ? 'attention' : freshness.totalPaths > 0 ? 'ready' : 'neutral'}
                >
                  {stale ? (
                    <>
                      <AlertTriangle className="size-3" aria-hidden="true" />
                      {t('growth.freshnessStaleBadge', {
                        missing: freshness.missingPaths.length,
                        total: freshness.totalPaths,
                        defaultValue: 'Stale · {{missing}}/{{total}} missing'
                      })}
                    </>
                  ) : freshness.totalPaths > 0 ? (
                    <>
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      {t('growth.freshnessReadyBadge', {
                        total: freshness.totalPaths,
                        defaultValue: 'Fresh · {{total}} paths'
                      })}
                    </>
                  ) : (
                    t('growth.freshnessUncheckedBadge', 'No path anchors')
                  )}
                </Badge>
              )}
            </div>
            <DialogDescription>
              {t(
                'growth.domainMapDescription',
                'Shared cross-repo map of entry paths, test commands, and agent ownership.'
              )}
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => onOpenChange(false)}
            aria-label={t('common.close', 'Close')}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
          {stale && freshness && freshness.missingPaths.length > 0 && (
            <div
              role="status"
              className="space-y-1.5 rounded-xl border border-status-attention/40 bg-status-attention/10 px-3.5 py-2.5 text-xs"
            >
              <div className="font-medium text-foreground">
                {t('growth.missingPathsTitle', 'Missing repository paths detected:')}
              </div>
              <ul className="max-h-24 space-y-0.5 overflow-y-auto font-mono text-[11px] text-muted-foreground select-text">
                {freshness.missingPaths.map((missing) => (
                  <li key={missing} className="truncate">
                    {missing}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <textarea
            aria-label="DOMAIN_MAP.md"
            disabled={mapState.loading}
            value={mapState.draft}
            onChange={(event) => mapState.edit(event.target.value)}
            placeholder={t(
              'growth.domainMapPlaceholder',
              'Document repo entry points, commands, and domain ownership using `repo/path` backticks...'
            )}
            className="min-h-0 flex-1 resize-none rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />

          {mapState.error && (
            <p role="alert" className="text-xs text-destructive">
              {mapState.error}
            </p>
          )}
        </div>

        <DialogFooter className="mt-0 flex-wrap justify-between gap-2 border-t border-border px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!mapState.daemon || !projectId || mapState.checking}
              onClick={() => void mapState.checkFreshness()}
            >
              <RefreshCw className={cn('size-3.5', mapState.checking && 'animate-spin')} />
              {t('growth.checkFreshness', 'Check freshness')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={
                !projectId || (!onRefreshViaLearn && (!mapState.daemon || !lead || refreshingLearn))
              }
              onClick={() => void handleRefreshLearn()}
            >
              <RefreshCw className={cn('size-3.5', refreshingLearn && 'animate-spin')} />
              {t('growth.refreshViaLeadLearn', {
                lead: leadName,
                defaultValue: 'Refresh via @{{lead}} /learn'
              })}
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {mapState.savedNotice && !mapState.dirty && (
              <span className="text-xs text-status-ready">{t('memory.saved', 'Saved')}</span>
            )}
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.close', 'Close')}
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={
                !mapState.daemon ||
                !projectId ||
                !mapState.dirty ||
                mapState.saving ||
                mapState.loading
              }
              onClick={() => void mapState.save()}
            >
              <Save className="size-3.5" aria-hidden="true" />
              {mapState.saving ? t('memory.saving', 'Saving…') : t('common.save', 'Save')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
