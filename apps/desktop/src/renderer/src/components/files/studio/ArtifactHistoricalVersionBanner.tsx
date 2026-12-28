import type { ArtifactRevisionSummary, ThreadArtifact } from '@cowoo/shared'
import { ArrowRight, GitCompareArrows, History, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  formatFullMessageTimestamp,
  formatMessageTimestamp
} from '@/components/thread/message-timestamp'
import { restoreArtifactRevision } from '@/state/thread-artifacts-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { ArtifactLiveUpdateBanner } from './ArtifactLiveUpdateBanner'

export function ArtifactHistoricalVersionBanner({
  projectId,
  threadId,
  artifact,
  revision,
  latestRevNum,
  archived,
  canCompare = true,
  onReturnToLatest,
  onCompare,
  onRestored
}: {
  readonly projectId: string
  readonly threadId: string | null
  readonly artifact?: ThreadArtifact
  readonly revision: ArtifactRevisionSummary | null
  readonly latestRevNum: number
  readonly archived: boolean
  readonly canCompare?: boolean
  onReturnToLatest(): void
  onCompare(rev: ArtifactRevisionSummary): void
  onRestored?(): void
}) {
  const { t, i18n } = useTranslation()
  const [restoring, setRestoring] = useState(false)
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)

  if (!revision || !threadId || !artifact) return null

  const actor =
    agents.find((agent) => agent.id === revision.agentId)?.name ??
    t(
      revision.authorKind === 'agent' ? 'agent.genericName' : `artifactActor.${revision.authorKind}`
    )

  async function handleRestore() {
    if (!threadId || !artifact || !revision || restoring || archived) return
    setRestoring(true)
    try {
      await restoreArtifactRevision(threadId, artifact.id, revision.id)
      onReturnToLatest()
      onRestored?.()
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div
      role="status"
      data-historical-version-banner
      data-viewing-rev={revision.revNum}
      data-latest-rev={latestRevNum}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-status-attention/35 bg-status-attention/10 px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2">
        <History className="mt-px size-3.5 shrink-0 text-status-attention" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="min-w-0 break-words font-semibold text-foreground">
            {t('studio.viewingHistoricalBanner', {
              version: revision.revNum,
              latest: latestRevNum
            })}
          </span>
          <span className="min-w-0 break-words text-[11px] text-muted-foreground">
            {actor} ·{' '}
            <time
              dateTime={new Date(revision.createdAt).toISOString()}
              title={formatFullMessageTimestamp(revision.createdAt, i18n.language)}
            >
              {formatMessageTimestamp(revision.createdAt, i18n.language)}
            </time>
          </span>
        </div>
      </div>

      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        {canCompare && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-historical-compare-btn
            onClick={() => onCompare(revision)}
          >
            <GitCompareArrows className="size-3" />
            <span>{t('studio.compareWithLatest')}</span>
          </Button>
        )}
        {!archived && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={restoring}
            data-historical-restore-btn
            onClick={() => void handleRestore()}
          >
            <RotateCcw className="size-3" />
            <span>{t('studio.restoreVersion', { version: revision.revNum })}</span>
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="default"
          data-historical-return-latest-btn
          onClick={onReturnToLatest}
        >
          <span>{t('studio.viewLatest', { version: latestRevNum })}</span>
          <ArrowRight className="size-3" />
        </Button>
      </div>
    </div>
  )
}

export function ArtifactRevisionBanners({
  projectId,
  threadId,
  artifact,
  viewingRev,
  latestRevNum,
  archived,
  reloadToken,
  showLiveUpdate = true,
  canCompare = true,
  onReturnToLatest,
  onCompare,
  onRestored
}: {
  readonly projectId: string
  readonly threadId: string | null
  readonly artifact?: ThreadArtifact
  readonly viewingRev: ArtifactRevisionSummary | null
  readonly latestRevNum: number
  readonly archived: boolean
  readonly reloadToken: number
  readonly showLiveUpdate?: boolean
  readonly canCompare?: boolean
  onReturnToLatest(): void
  onCompare(rev: ArtifactRevisionSummary): void
  onRestored?(): void
}) {
  if (viewingRev) {
    return (
      <ArtifactHistoricalVersionBanner
        projectId={projectId}
        threadId={threadId}
        artifact={artifact}
        revision={viewingRev}
        latestRevNum={latestRevNum}
        archived={archived}
        canCompare={canCompare}
        onReturnToLatest={onReturnToLatest}
        onCompare={onCompare}
        onRestored={onRestored}
      />
    )
  }
  if (!showLiveUpdate) return null
  return (
    <ArtifactLiveUpdateBanner
      projectId={projectId}
      threadId={threadId}
      artifact={artifact}
      archived={archived}
      reloadToken={reloadToken}
      onCompare={onCompare}
      onRestored={onRestored}
    />
  )
}
