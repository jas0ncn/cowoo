import type { AgentAssetRevision, RevertGrowthEventConflict } from '@cowoo/shared'
import { AlertTriangle, Undo2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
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
import { getGrowthEventRevisions, revertGrowthEvent } from '@/services/daemon-growth-client'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { GrowthRevisionDiffBlock } from './GrowthRevisionDiffBlock'
import { findAgentById, formatRelativeGrowthTime, growthKindBadgeVariant } from './growth-helpers'

export function GrowthDiffDialog() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const agentsByProject = useWorkspaceStore((s) => s.agentsByProject)
  const diffDialogEventId = useGrowthEventsStore((s) => s.diffDialogEventId)
  const events = useGrowthEventsStore((s) => s.events)
  const closeDiffDialog = useGrowthEventsStore((s) => s.closeDiffDialog)
  const updateEvent = useGrowthEventsStore((s) => s.updateEvent)

  const [revisions, setRevisions] = useState<AgentAssetRevision[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const [conflicts, setConflicts] = useState<RevertGrowthEventConflict[] | null>(null)

  const event = diffDialogEventId
    ? (events.find((item) => item.id === diffDialogEventId) ?? null)
    : null
  const agent = event ? findAgentById(agentsByProject, event.agentId) : null

  useEffect(() => {
    setConflicts(null)
    setError(null)
    if (!diffDialogEventId || !daemon) {
      setRevisions([])
      return
    }
    let cancelled = false
    setLoading(true)
    void getGrowthEventRevisions(daemon, diffDialogEventId)
      .then((list) => {
        if (!cancelled) setRevisions(list)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : t('growth.loadRevisionsError', 'Failed to load diff')
          )
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid re-fetching on i18n t updates
  }, [daemon, diffDialogEventId])

  const handleRevert = async (force: boolean) => {
    if (!daemon || !diffDialogEventId || reverting) return
    setReverting(true)
    setError(null)
    try {
      const result = await revertGrowthEvent(
        daemon,
        diffDialogEventId,
        force ? { force: true } : {}
      )
      updateEvent(result.event)
      if (result.status === 'conflict') {
        setConflicts(result.conflicts)
        return
      }
      setConflicts(null)
      const nextRevisions = await getGrowthEventRevisions(daemon, diffDialogEventId).catch(
        () => null
      )
      if (nextRevisions) setRevisions(nextRevisions)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('growth.revertError', 'Revert failed'))
    } finally {
      setReverting(false)
    }
  }

  const isReverted = event?.revertedAt !== null && event?.revertedAt !== undefined

  return (
    <Dialog open={Boolean(diffDialogEventId)} onOpenChange={(open) => !open && closeDiffDialog()}>
      <DialogContent
        showClose={false}
        className="flex h-[min(42rem,calc(100dvh-3rem))] w-[min(50rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden p-0"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="truncate">
                {event?.title || t('growth.diffDialogTitle', 'Growth Diff')}
              </DialogTitle>
              {event && (
                <Badge variant={growthKindBadgeVariant(event.kind)}>
                  {t(`growth.kind_${event.kind}`, event.kind)}
                </Badge>
              )}
              {isReverted && <Badge variant="neutral">{t('growth.reverted', 'Reverted')}</Badge>}
            </div>
            <DialogDescription className="flex flex-wrap items-center gap-2">
              {agent && <span>@{agent.name}</span>}
              {event && <span>· {formatRelativeGrowthTime(event.createdAt, t)}</span>}
              {event?.summary && <span>· {event.summary}</span>}
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={closeDiffDialog}
            aria-label={t('common.close', 'Close')}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {conflicts && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-xl border border-status-attention/40 bg-status-attention/10 p-3 text-xs text-foreground"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-attention" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">
                    {t(
                      'growth.revertConflictTitle',
                      'One or more files were modified after this update:'
                    )}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground select-text">
                    {conflicts.map((item) => item.assetKey).join(', ')}
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="xs" onClick={() => setConflicts(null)}>
                  {t('common.cancel', 'Cancel')}
                </Button>
                <Button
                  variant="destructive"
                  size="xs"
                  disabled={reverting}
                  onClick={() => void handleRevert(true)}
                >
                  {t('growth.forceRevert', 'Force Revert')}
                </Button>
              </div>
            </div>
          )}

          {loading && (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {t('common.loading', 'Loading')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {!loading && !error && revisions.length === 0 && (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {event?.metadata.revisionsPruned === true
                ? t('growth.revisionsExpired', 'Revision history expired')
                : t('growth.noRevisions', 'No file revisions recorded for this event.')}
            </p>
          )}
          {revisions.map((revision) => (
            <GrowthRevisionDiffBlock key={revision.id} revision={revision} />
          ))}
        </div>

        <DialogFooter className="mt-0 border-t border-border px-5 py-3">
          <Button variant="ghost" size="sm" onClick={closeDiffDialog}>
            {t('common.close', 'Close')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={
              !daemon ||
              isReverted ||
              reverting ||
              revisions.length === 0 ||
              event?.metadata.revisionsPruned === true
            }
            onClick={() => void handleRevert(false)}
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            {isReverted
              ? t('growth.reverted', 'Reverted')
              : t('growth.undoRevert', 'Undo / Revert')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
