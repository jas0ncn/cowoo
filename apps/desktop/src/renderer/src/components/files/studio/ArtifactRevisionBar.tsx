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
  comparingRev,
  onCompare,
  onRestored
}: {
  projectId: string
  threadId: string | null
  artifact?: ThreadArtifact
  archived: boolean
  comparingRev: ArtifactRevisionSummary | null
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

  if (!threadId || !artifact || (artifact.revisionCount < 2 && !comparingRev)) return null

  const latestNum = revisions[0]?.revNum ?? artifact.revisionCount
  const timeFmt = new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' })

  async function handleRestore(rev: ArtifactRevisionSummary) {
    if (!threadId || !artifact || restoring || archived) return
    setRestoring(true)
    try {
      await restoreArtifactRevision(threadId, artifact.id, rev.id)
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
          variant={comparingRev ? 'secondary' : 'ghost'}
          size="xs"
          data-revision-compare-trigger
          className="h-7 shrink-0 gap-1 px-2 text-xs"
        >
          <History className="size-3.5" />
          <span>
            v{latestNum} · {t('studio.compare')}
          </span>
          <ChevronDown className="size-3 opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-1.5">
        <div className="mb-1 flex items-center justify-between px-1.5 py-1 text-[11px] font-medium text-muted-foreground">
          <span>{t('studio.revisionsTitle')}</span>
          {comparingRev && (
            <button
              type="button"
              className="text-brand-text hover:underline"
              onClick={() => {
                onCompare(null)
                setOpen(false)
              }}
            >
              {t('studio.exitCompare')}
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
                {!isCurrent && rev.hasBlob && (
                  <div className="flex shrink-0 items-center gap-1">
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
