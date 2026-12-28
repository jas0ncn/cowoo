import type { ArtifactRevisionSummary } from './artifact-selection-schema.js'
import type { ArtifactAuthorKind } from './thread-artifact-schema.js'

export interface ArtifactRevisionMatchTarget {
  readonly turnId: string | null
  readonly occurredAt: number
  readonly authorKind?: ArtifactAuthorKind
  readonly agentId?: string | null
}

export interface ArtifactRevisionMatchResult {
  readonly revision: ArtifactRevisionSummary | null
  readonly isLatest: boolean
}

const REVISION_TIMESTAMP_TOLERANCE_MS = 300_000

export function matchArtifactRevision(
  revisions: readonly ArtifactRevisionSummary[],
  target: ArtifactRevisionMatchTarget
): ArtifactRevisionMatchResult {
  if (revisions.length <= 1) {
    return { revision: null, isLatest: true }
  }
  const ordered = revisions.toSorted((a, b) => b.revNum - a.revNum)
  const latest = ordered[0]!

  if (target.turnId) {
    const turnMatches = ordered.filter((rev) => rev.turnId === target.turnId)
    if (turnMatches.length > 0) {
      const best = turnMatches.find((rev) => rev.hasBlob) ?? turnMatches[0]!
      if (best.id === latest.id) return { revision: best, isLatest: true }
      return { revision: best.hasBlob ? best : null, isLatest: false }
    }
  }

  const sameActor = target.authorKind
    ? ordered.filter(
        (rev) =>
          rev.authorKind === target.authorKind &&
          (target.authorKind !== 'agent' || rev.agentId === (target.agentId ?? null))
      )
    : []
  const pool = sameActor.length > 0 ? sameActor : ordered
  const withinWindow = pool
    .map((rev) => ({ rev, delta: Math.abs(rev.createdAt - target.occurredAt) }))
    .filter(({ delta }) => delta <= REVISION_TIMESTAMP_TOLERANCE_MS)
    .toSorted(
      (a, b) =>
        a.delta - b.delta ||
        Number(b.rev.hasBlob) - Number(a.rev.hasBlob) ||
        b.rev.revNum - a.rev.revNum
    )

  const best = withinWindow[0]?.rev
  if (!best) return { revision: null, isLatest: false }
  if (best.id === latest.id) return { revision: best, isLatest: true }
  return { revision: best.hasBlob ? best : null, isLatest: false }
}
