import {
  matchArtifactRevision,
  type ArtifactRevisionSummary,
  type ThreadArtifact
} from '@cowoo/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  EMPTY_REVISIONS,
  fetchArtifactRevisions,
  useThreadArtifactsStore
} from '@/state/thread-artifacts-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'

export function useArtifactRevisionView({
  tab,
  scope,
  threadId,
  artifact
}: {
  readonly tab: WorkspaceFileTab
  readonly scope: string
  readonly threadId: string | null
  readonly artifact?: ThreadArtifact
}) {
  const [viewingRev, setViewingRev] = useState<ArtifactRevisionSummary | null>(null)
  const [comparingRev, setComparingRev] = useState<ArtifactRevisionSummary | null>(null)
  const handledSeqRef = useRef(0)

  const storedRevisions = useThreadArtifactsStore((s) =>
    threadId && artifact ? s[threadId]?.revisionsByArtifact?.[artifact.id] : undefined
  )
  const revisions = storedRevisions ?? EMPTY_REVISIONS
  const latestRevNum = revisions[0]?.revNum ?? Math.max(1, artifact?.revisionCount ?? 1)
  const tabId = toolTabId(tab)

  useEffect(() => {
    if (!threadId || !artifact) return
    if (artifact.revisionCount < 2 && !tab.revisionTarget) return
    void fetchArtifactRevisions(threadId, artifact.id).catch(() => {})
  }, [threadId, artifact?.id, artifact?.revisionCount, tab.revisionTarget])

  useEffect(() => {
    const seq = tab.revisionRequestSeq ?? 0
    if (!seq || seq === handledSeqRef.current) return

    const target = tab.revisionTarget
    if (!target) {
      handledSeqRef.current = seq
      setViewingRev(null)
      setComparingRev(null)
      return
    }
    if (!threadId) {
      handledSeqRef.current = seq
      setViewingRev(null)
      setComparingRev(null)
      return
    }
    if (!artifact) return
    if (artifact.revisionCount < 2) {
      handledSeqRef.current = seq
      setViewingRev(null)
      setComparingRev(null)
      return
    }
    if (storedRevisions === undefined) return

    handledSeqRef.current = seq
    const matched = matchArtifactRevision(storedRevisions, target)
    if (!matched.isLatest && matched.revision?.hasBlob) {
      setViewingRev(matched.revision)
      setComparingRev(null)
    } else {
      setViewingRev(null)
      setComparingRev(null)
    }
  }, [artifact, storedRevisions, tab.revisionRequestSeq, tab.revisionTarget, threadId])

  useEffect(() => {
    if (!viewingRev || !revisions[0]) return
    if (viewingRev.id === revisions[0].id) {
      setViewingRev(null)
    }
  }, [revisions, viewingRev])

  const clearTabRevisionTarget = useCallback(() => {
    useUiShellStore.getState().updateFileTab(tabId, { revisionTarget: null }, scope)
  }, [scope, tabId])

  const viewRevision = useCallback(
    (rev: ArtifactRevisionSummary | null) => {
      setComparingRev(null)
      if (!rev || rev.id === revisions[0]?.id) {
        setViewingRev(null)
        clearTabRevisionTarget()
        return
      }
      setViewingRev(rev)
      useUiShellStore.getState().updateFileTab(
        tabId,
        {
          revisionTarget: {
            turnId: rev.turnId,
            occurredAt: rev.createdAt,
            authorKind: rev.authorKind,
            agentId: rev.agentId
          }
        },
        scope
      )
    },
    [clearTabRevisionTarget, revisions, scope, tabId]
  )

  const compareRevision = useCallback(
    (rev: ArtifactRevisionSummary | null) => {
      setViewingRev(null)
      setComparingRev(rev)
      clearTabRevisionTarget()
    },
    [clearTabRevisionTarget]
  )

  const exitToLatest = useCallback(() => {
    setViewingRev(null)
    setComparingRev(null)
    clearTabRevisionTarget()
  }, [clearTabRevisionTarget])

  return {
    revisions,
    latestRevNum,
    viewingRev,
    comparingRev,
    viewRevision,
    compareRevision,
    exitToLatest
  }
}
