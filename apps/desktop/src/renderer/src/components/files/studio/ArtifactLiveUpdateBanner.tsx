import type { ArtifactRevisionSummary, ThreadArtifact } from '@cowoo/shared'
import { X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  EMPTY_REVISIONS,
  restoreArtifactRevision,
  useThreadArtifactsStore
} from '@/state/thread-artifacts-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'

export function ArtifactLiveUpdateBanner({
  projectId,
  threadId,
  artifact,
  archived,
  reloadToken,
  onCompare,
  onRestored
}: {
  projectId: string
  threadId: string | null
  artifact?: ThreadArtifact
  archived: boolean
  reloadToken: number
  onCompare(rev: ArtifactRevisionSummary): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [dismissedAt, setDismissedAt] = useState(0)
  const revisions = useThreadArtifactsStore((s) =>
    threadId && artifact
      ? (s[threadId]?.revisionsByArtifact?.[artifact.id] ?? EMPTY_REVISIONS)
      : EMPTY_REVISIONS
  )
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)

  if (!reloadToken || reloadToken === dismissedAt || !threadId || !artifact) return null
  const prev = revisions[1]
  if (!prev || !prev.hasBlob) return null

  const actor =
    agents.find((a) => a.id === artifact.updatedByAgentId)?.name ??
    t(artifact.updatedByKind === 'human' ? 'artifactActor.human' : 'artifactActor.local')

  return (
    <div
      role="status"
      data-live-update-banner
      className="flex shrink-0 items-center gap-2 border-b border-brand-text/25 bg-brand-soft/60 px-3 py-1.5 text-xs"
    >
      <span className="min-w-0 flex-1 truncate text-foreground">
        {t('studio.updatedBanner', {
          version: revisions[0]?.revNum ?? artifact.revisionCount,
          actor
        })}
      </span>
      <Button size="xs" variant="outline" onClick={() => onCompare(prev)}>
        {t('studio.compare')}
      </Button>
      {!archived && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void restoreArtifactRevision(threadId, artifact.id, prev.id).then(() => {
              setDismissedAt(reloadToken)
              onRestored?.()
            })
          }
        >
          {t('studio.restoreVersion', { version: prev.revNum })}
        </Button>
      )}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={t('common.close', 'Close')}
        onClick={() => setDismissedAt(reloadToken)}
      >
        <X />
      </Button>
    </div>
  )
}
