import {
  artifactActorKey,
  buildArtifactFileTree,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  disambiguateArtifactNames,
  getArtifactParticipants,
  groupArtifactsByDirectory,
  matchArtifactRevision,
  sortArtifactsNaturally,
  type ArtifactAuthorKind,
  type ArtifactCategory,
  type ArtifactFileTreeNode,
  type ArtifactMemberGroup,
  type ArtifactTimelineTurn,
  type ThreadArtifact
} from '@cowoo/shared'
import type { ArtifactActorLabel } from './artifact-labels'

export {
  artifactActorKey,
  buildArtifactFileTree,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  disambiguateArtifactNames,
  getArtifactParticipants,
  groupArtifactsByDirectory,
  matchArtifactRevision,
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

function matchesActorQuery(
  kind: ArtifactAuthorKind,
  agentId: string | null,
  actorNeedle: string,
  actorLabel?: ArtifactActorLabel
): boolean {
  return Boolean(actorNeedle && actorLabel?.(kind, agentId).toLowerCase().includes(actorNeedle))
}

function matchesFileNeedle(artifact: ThreadArtifact, rawNeedle: string): boolean {
  return (
    artifact.fileName.toLowerCase().includes(rawNeedle) ||
    artifact.displayPath.toLowerCase().includes(rawNeedle)
  )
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
    const participants = getArtifactParticipants(artifact)
    if (
      actorFilter &&
      !participants.some((participant) => actorFilter.has(participant.memberKey))
    ) {
      return false
    }
    if (rawNeedle) {
      const hitFile = matchesFileNeedle(artifact, rawNeedle)
      const hitActor =
        Boolean(actorNeedle) &&
        participants.some((participant) =>
          matchesActorQuery(participant.kind, participant.agentId, actorNeedle, criteria.actorLabel)
        )
      if (!hitFile && !hitActor) {
        return false
      }
    }
    return true
  })
}

export function filterArtifactMemberGroups(
  groups: readonly ArtifactMemberGroup[],
  criteria: Pick<ArtifactFilterCriteria, 'query' | 'actorKeys' | 'actorLabel'>
): ArtifactMemberGroup[] {
  const actorFilter = criteria.actorKeys?.length ? new Set(criteria.actorKeys) : null
  const rawNeedle = criteria.query.trim().toLowerCase()
  const atNeedle = rawNeedle.startsWith('@') ? rawNeedle.slice(1) : ''

  return groups.filter((group) => {
    if (actorFilter && !actorFilter.has(group.memberKey)) return false
    if (atNeedle) {
      const hitGroupActor = matchesActorQuery(
        group.authorKind,
        group.agentId,
        atNeedle,
        criteria.actorLabel
      )
      const hitGroupFile = group.artifacts.some((artifact) =>
        matchesFileNeedle(artifact, rawNeedle)
      )
      if (!hitGroupActor && !hitGroupFile) return false
    }
    return true
  })
}

export function filterArtifactTimelineTurns(
  turns: readonly ArtifactTimelineTurn[],
  criteria: Pick<ArtifactFilterCriteria, 'query' | 'actorKeys' | 'actorLabel'>
): ArtifactTimelineTurn[] {
  const actorFilter = criteria.actorKeys?.length ? new Set(criteria.actorKeys) : null
  const rawNeedle = criteria.query.trim().toLowerCase()
  const atNeedle = rawNeedle.startsWith('@') ? rawNeedle.slice(1) : ''

  return turns.filter((turn) => {
    const memberKey = artifactActorKey(turn.authorKind, turn.agentId)
    if (actorFilter && !actorFilter.has(memberKey)) return false
    if (atNeedle) {
      const hitTurnActor = matchesActorQuery(
        turn.authorKind,
        turn.agentId,
        atNeedle,
        criteria.actorLabel
      )
      const hitTurnFile = turn.artifacts.some((artifact) => matchesFileNeedle(artifact, rawNeedle))
      if (!hitTurnActor && !hitTurnFile) return false
    }
    return true
  })
}
