import {
  artifactActorKey,
  buildArtifactFileTree,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  disambiguateArtifactNames,
  groupArtifactsByDirectory,
  sortArtifactsNaturally,
  type ArtifactCategory,
  type ArtifactFileTreeNode,
  type ArtifactMemberGroup,
  type ThreadArtifact
} from '@cowoo/shared'
import type { ArtifactActorLabel } from './artifact-labels'

export {
  artifactActorKey,
  buildArtifactFileTree,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  disambiguateArtifactNames,
  groupArtifactsByDirectory,
  sortArtifactsNaturally,
  type ArtifactFileTreeNode,
  type ArtifactMemberGroup
}

export interface ArtifactFilterCriteria {
  coreOnly: boolean
  category: ArtifactCategory | null
  query: string
  actorKeys?: readonly string[]
  actorLabel?: ArtifactActorLabel
}

export function filterArtifacts(
  artifacts: readonly ThreadArtifact[],
  criteria: ArtifactFilterCriteria
): ThreadArtifact[] {
  const rawNeedle = criteria.query.trim().toLowerCase()
  const actorNeedle = rawNeedle.startsWith('@') ? rawNeedle.slice(1) : rawNeedle
  const actorFilter = criteria.actorKeys?.length ? new Set(criteria.actorKeys) : null

  return artifacts.filter((artifact) => {
    if (criteria.coreOnly && (!artifact.isDeliverable || artifact.status === 'deleted')) {
      return false
    }
    if (criteria.category && artifact.category !== criteria.category) {
      return false
    }
    if (
      actorFilter &&
      !actorFilter.has(artifactActorKey(artifact.updatedByKind, artifact.updatedByAgentId))
    ) {
      return false
    }
    if (rawNeedle) {
      const hitFile =
        artifact.fileName.toLowerCase().includes(rawNeedle) ||
        artifact.displayPath.toLowerCase().includes(rawNeedle)
      const hitActor =
        Boolean(actorNeedle) &&
        Boolean(
          criteria
            .actorLabel?.(artifact.updatedByKind, artifact.updatedByAgentId)
            .toLowerCase()
            .includes(actorNeedle)
        )
      if (!hitFile && !hitActor) {
        return false
      }
    }
    return true
  })
}
