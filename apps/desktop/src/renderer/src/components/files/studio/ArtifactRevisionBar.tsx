import type { ArtifactRevisionSummary, ThreadArtifact } from '@cowoo/shared'
import { ChevronDown, History } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import {
  EMPTY_REVISIONS,
  fetchArtifactRevisions,
  restoreArtifactRevision,
  useThreadArtifactsStore
} from '@/state/thread-artifacts-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'

export { ArtifactLiveUpdateBanner } from './ArtifactLiveUpdateBanner'

export function useArtifactForFile(threadId: string | null, logicalPath: string) {
  return useThreadArtifactsStore((s) =>
    threadId
      ? s[threadId]?.data?.artifacts.find((item) => item.logicalPath === logicalPath)
      : undefined
  )
}

export function ArtifactRevisionBar({
  projectId,
  threadId,
  artifact,
  archived,
  viewingRev = null,
  comparingRev,
  canCompare = true,
  onViewRevision,
  onCompare,
  onRestored
}: {
  projectId: string
  threadId: string | null
  artifact?: ThreadArtifact
  archived: boolean
  viewingRev?: ArtifactRevisionSummary | null
  comparingRev: ArtifactRevisionSummary | null
  canCompare?: boolean
  onViewRevision?(rev: ArtifactRevisionSummary | null): void
  onCompare(rev: ArtifactRevisionSummary | null): void
  onRestored?(): void
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const revisions = useThreadArtifactsStore((s) =>
    threadId && artifact
      ? (s[threadId]?.revisionsByArtifact?.[artifact.id] ?? EMPTY_REVISIONS)
      : EMPTY_REVISIONS
  )
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)

  useEffect(() => {
    if (!threadId || !artifact || artifact.revisionCount < 2) return
    void fetchArtifactRevisions(threadId, artifact.id).catch(() => {})
  }, [threadId, artifact?.id, artifact?.revisionCount])

  if (!threadId || !artifact || (artifact.revisionCount < 2 && !comparingRev && !viewingRev)) {
    return null
  }

  const latestNum = revisions[0]?.revNum ?? artifact.revisionCount
  const timeFmt = new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' })

  async function handleRestore(rev: ArtifactRevisionSummary) {
    if (!threadId || !artifact || restoring || archived) return
    setRestoring(true)
    try {
      await restoreArtifactRevision(threadId, artifact.id, rev.id)
      onViewRevision?.(null)
      onCompare(null)
      setOpen(false)
      onRestored?.()
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={viewingRev || comparingRev ? 'secondary' : 'ghost'}
          size="xs"
          data-revision-compare-trigger
          className={cn(
            'h-7 shrink-0 gap-1 px-2 text-xs',
            viewingRev &&
              'border border-status-attention/40 bg-status-attention/15 text-status-attention hover:bg-status-attention/20'
          )}
        >
          <History className="size-3.5" />
          <span>
            {viewingRev
              ? `v${viewingRev.revNum} / v${latestNum}`
              : `v${latestNum} · ${t('studio.compare')}`}
          </span>
          <ChevronDown className="size-3 opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-84 p-1.5">
        <div className="mb-1 flex items-center justify-between px-1.5 py-1 text-[11px] font-medium text-muted-foreground">
          <span>{t('studio.revisionsTitle')}</span>
          {(comparingRev || (viewingRev && onViewRevision)) && (
            <button
              type="button"
              className="text-brand-text hover:underline"
              onClick={() => {
                if (comparingRev) onCompare(null)
                else onViewRevision?.(null)
                setOpen(false)
              }}
            >
              {comparingRev
                ? t('studio.exitCompare')
                : t('studio.viewLatest', { version: latestNum })}
            </button>
          )}
        </div>
        <div className="max-h-60 space-y-0.5 overflow-auto">
          {revisions.map((rev, idx) => {
            const actor =
              agents.find((a) => a.id === rev.agentId)?.name ??
              t(
                rev.authorKind === 'agent' ? 'agent.genericName' : `artifactActor.${rev.authorKind}`
              )
            const isCurrent = idx === 0
            return (
              <div
                key={rev.id}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs hover:bg-accent"
              >
                <span className="font-mono font-semibold text-foreground">v{rev.revNum}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                  {isCurrent
                    ? t('studio.currentVersion')
                    : `${actor} · ${timeFmt.format(rev.createdAt)}`}
                </span>
                {isCurrent && (viewingRev || comparingRev) && onViewRevision && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-6 px-1.5 text-[11px] font-medium text-brand-text"
                    onClick={() => {
                      onViewRevision(null)
                      onCompare(null)
                      setOpen(false)
                    }}
                  >
                    {t('studio.view')}
                  </Button>
                )}
                {!isCurrent && rev.hasBlob && (
                  <div className="flex shrink-0 items-center gap-1">
                    {onViewRevision && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-label={t('studio.viewVersion', { version: rev.revNum })}
                        className={cn(
                          'h-6 px-1.5 text-[11px] font-medium',
                          viewingRev?.id === rev.id
                            ? 'bg-status-attention/15 text-status-attention'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                        onClick={() => {
                          onViewRevision(rev)
                          setOpen(false)
                        }}
                      >
                        {t('studio.view')}
                      </Button>
                    )}
                    {canCompare && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-label={t('studio.compareWith', { version: rev.revNum })}
                        className={cn(
                          'h-6 px-1.5 text-[11px] font-medium',
                          comparingRev?.id === rev.id
                            ? 'bg-brand-soft text-brand-text'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                        onClick={() => {
                          onCompare(rev)
                          setOpen(false)
                        }}
                      >
                        {t('studio.compare')}
                      </Button>
                    )}
                    {!archived && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={restoring}
                        aria-label={t('studio.restoreVersion', { version: rev.revNum })}
                        className="h-6 px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                        onClick={() => void handleRestore(rev)}
                      >
                        {t('studio.restore')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
