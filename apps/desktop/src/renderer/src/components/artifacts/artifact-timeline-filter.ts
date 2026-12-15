import type { ArtifactCategory, ArtifactTimelineTurn, ThreadArtifact } from '@cowoo/shared'
import { artifactMemberKey } from './ArtifactsDrawerHeader'

export function filterArtifactTimeline(
  all: readonly ArtifactTimelineTurn[],
  category: ArtifactCategory | null,
  member: string,
  query: string
) {
  const normalized = query.trim().toLocaleLowerCase()
  const visible = new Set<string>()
  const matches = (artifact: ThreadArtifact) =>
    (!category || artifact.category === category) &&
    (!normalized || artifact.displayPath.toLocaleLowerCase().includes(normalized))
  for (const turn of all) {
    if (member && artifactMemberKey(turn) !== member) continue
    for (const artifact of turn.artifacts) if (matches(artifact)) visible.add(artifact.id)
  }
  return all
    .map((turn) => ({
      ...turn,
      artifacts: turn.artifacts.filter(({ id }) => visible.has(id)),
      movedToLaterTurns:
        !member || artifactMemberKey(turn) === member
          ? turn.movedToLaterTurns.filter(({ artifactId }) => visible.has(artifactId))
          : []
    }))
    .filter((turn) => turn.artifacts.length || turn.movedToLaterTurns.length)
}
