import type {
  ArtifactAuthorKind,
  ArtifactLineageEvent,
  ArtifactStatus,
  ArtifactTimelineTurn,
  ThreadArtifact
} from './thread-artifact-schema.js'
import { compareArtifactNamesNatural } from './thread-artifact-selectors.js'

export interface ArtifactParticipant {
  readonly memberKey: string
  readonly kind: ArtifactAuthorKind
  readonly agentId: string | null
}

export interface ArtifactMemberGroup {
  readonly memberKey: string
  readonly authorKind: ArtifactAuthorKind
  readonly agentId: string | null
  readonly latestUpdatedAt: number
  readonly artifacts: readonly ThreadArtifact[]
}

export function artifactActorKey(kind: ArtifactAuthorKind, agentId: string | null): string {
  return kind === 'agent' ? `agent:${agentId ?? 'unknown'}` : kind
}

export function artifactTurnKey(turnId: string | null, kind: ArtifactAuthorKind, time: number) {
  return turnId ?? `${kind}:${Math.floor(time / 300_000)}`
}

function resolveArtifactEvents(artifact: ThreadArtifact): readonly ArtifactLineageEvent[] {
  if (artifact.lineage.length > 0) return artifact.lineage
  return [
    {
      id: `${artifact.id}:latest`,
      turnId: artifact.latestTurnId,
      messageId: artifact.latestMessageId,
      authorKind: artifact.updatedByKind,
      agentId: artifact.updatedByAgentId,
      action: artifact.status,
      occurredAt: artifact.updatedAt
    }
  ]
}

function mergeTurnAction(earlier: ArtifactStatus, next: ArtifactStatus): ArtifactStatus {
  if (earlier === 'added' && next !== 'deleted') return 'added'
  return next
}

function projectArtifactForEvent(
  artifact: ThreadArtifact,
  event: Pick<
    ArtifactLineageEvent,
    'action' | 'authorKind' | 'agentId' | 'occurredAt' | 'turnId' | 'messageId'
  >
): ThreadArtifact {
  return {
    ...artifact,
    status: event.action,
    updatedByKind: event.authorKind,
    updatedByAgentId: event.agentId,
    updatedAt: event.occurredAt,
    latestTurnId: event.turnId,
    latestMessageId: event.messageId
  }
}

export function getArtifactParticipants(artifact: ThreadArtifact): ArtifactParticipant[] {
  const seen = new Map<string, ArtifactParticipant>()
  for (const event of resolveArtifactEvents(artifact)) {
    const memberKey = artifactActorKey(event.authorKind, event.agentId)
    if (!seen.has(memberKey)) {
      seen.set(memberKey, { memberKey, kind: event.authorKind, agentId: event.agentId })
    }
  }
  return [...seen.values()]
}

export function buildArtifactMemberGroups(
  artifacts: readonly ThreadArtifact[]
): ArtifactMemberGroup[] {
  const groups = new Map<
    string,
    {
      memberKey: string
      authorKind: ArtifactAuthorKind
      agentId: string | null
      latestUpdatedAt: number
      artifacts: ThreadArtifact[]
    }
  >()

  for (const artifact of artifacts) {
    const latestByMember = new Map<string, ArtifactLineageEvent>()
    for (const event of resolveArtifactEvents(artifact)) {
      const memberKey = artifactActorKey(event.authorKind, event.agentId)
      const previous = latestByMember.get(memberKey)
      if (!previous || event.occurredAt >= previous.occurredAt) {
        latestByMember.set(memberKey, event)
      }
    }

    for (const [memberKey, event] of latestByMember) {
      let group = groups.get(memberKey)
      if (!group) {
        group = {
          memberKey,
          authorKind: event.authorKind,
          agentId: event.agentId,
          latestUpdatedAt: event.occurredAt,
          artifacts: []
        }
        groups.set(memberKey, group)
      } else if (event.occurredAt > group.latestUpdatedAt) {
        group.latestUpdatedAt = event.occurredAt
      }
      group.artifacts.push(projectArtifactForEvent(artifact, event))
    }
  }

  return [...groups.values()]
    .filter((group) => group.artifacts.length > 0)
    .toSorted(
      (a, b) => b.latestUpdatedAt - a.latestUpdatedAt || a.memberKey.localeCompare(b.memberKey)
    )
    .map((group) => ({
      ...group,
      artifacts: group.artifacts.toSorted(
        (a, b) =>
          b.updatedAt - a.updatedAt ||
          compareArtifactNamesNatural(a.fileName, b.fileName) ||
          compareArtifactNamesNatural(a.logicalPath, b.logicalPath)
      )
    }))
}

export function buildArtifactTimelineTurns(
  artifacts: readonly ThreadArtifact[]
): ArtifactTimelineTurn[] {
  const turns = new Map<string, ArtifactTimelineTurn>()
  for (const artifact of artifacts) {
    const perTurn = new Map<string, ArtifactLineageEvent>()
    const orderedEvents = resolveArtifactEvents(artifact).toSorted(
      (a, b) => a.occurredAt - b.occurredAt
    )
    for (const event of orderedEvents) {
      const turnKey = artifactTurnKey(event.turnId, event.authorKind, event.occurredAt)
      const previous = perTurn.get(turnKey)
      if (!previous) {
        perTurn.set(turnKey, event)
      } else {
        perTurn.set(turnKey, {
          ...event,
          action: mergeTurnAction(previous.action, event.action),
          messageId: event.messageId ?? previous.messageId,
          occurredAt: Math.max(previous.occurredAt, event.occurredAt)
        })
      }
    }

    for (const [turnKey, event] of perTurn) {
      let turn = turns.get(turnKey)
      if (!turn) {
        turn = {
          turnKey,
          turnId: event.turnId,
          messageId: event.messageId,
          authorKind: event.authorKind,
          agentId: event.agentId,
          timestamp: event.occurredAt,
          artifacts: [],
          movedToLaterTurns: []
        }
        turns.set(turnKey, turn)
      } else if (event.occurredAt >= turn.timestamp) {
        turn.timestamp = event.occurredAt
        turn.messageId = event.messageId ?? turn.messageId
      } else if (!turn.messageId && event.messageId) {
        turn.messageId = event.messageId
      }
      turn.artifacts.push(projectArtifactForEvent(artifact, event))
    }
  }
  return [...turns.values()]
    .filter((turn) => turn.artifacts.length > 0)
    .toSorted((a, b) => b.timestamp - a.timestamp || a.turnKey.localeCompare(b.turnKey))
    .map((turn) => ({
      ...turn,
      artifacts: turn.artifacts.toSorted(
        (a, b) => b.updatedAt - a.updatedAt || a.fileName.localeCompare(b.fileName)
      )
    }))
}
