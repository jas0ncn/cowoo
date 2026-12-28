import type { Agent, ThreadArtifact } from '@cowoo/shared'
import { useMemo, type MouseEvent } from 'react'
import { ArtifactCompactRow } from './ArtifactCompactRow'
import type { ArtifactsFilesViewMode } from './ArtifactFilesViewModeToggle'
import { ArtifactFileTree } from './ArtifactFileTree'
import type { ArtifactActorLabel } from './artifact-labels'
import {
  buildArtifactFileTree,
  disambiguateArtifactNames,
  sortArtifactsNaturally
} from './artifact-list-selectors'

export function ArtifactsFilesView({
  artifacts,
  agents,
  viewMode,
  activePath,
  archived,
  selecting,
  selected,
  actorLabel,
  onOpen,
  onDismiss,
  onReference
}: {
  artifacts: readonly ThreadArtifact[]
  agents: readonly Agent[]
  viewMode: ArtifactsFilesViewMode
  activePath?: string | null
  archived: boolean
  selecting: boolean
  selected: ReadonlySet<string>
  actorLabel: ArtifactActorLabel
  onOpen(artifact: ThreadArtifact, event: MouseEvent, pin: boolean): void
  onDismiss(artifact: ThreadArtifact): void
  onReference(artifacts: readonly ThreadArtifact[], ask: boolean): void
}) {
  const treeNodes = useMemo(
    () => (viewMode === 'tree' ? buildArtifactFileTree(artifacts) : []),
    [artifacts, viewMode]
  )
  const flatSorted = useMemo(
    () => (viewMode === 'list' ? sortArtifactsNaturally(artifacts) : []),
    [artifacts, viewMode]
  )
  const collisions = useMemo(
    () => (viewMode === 'list' ? disambiguateArtifactNames(flatSorted) : new Map<string, string>()),
    [flatSorted, viewMode]
  )

  if (viewMode === 'tree') {
    return (
      <ArtifactFileTree
        nodes={treeNodes}
        agents={agents}
        activePath={activePath}
        archived={archived}
        selecting={selecting}
        selected={selected}
        actorLabel={actorLabel}
        onOpen={onOpen}
        onDismiss={onDismiss}
        onReference={onReference}
      />
    )
  }

  return (
    <div className="space-y-0.5">
      {flatSorted.map((artifact) => (
        <ArtifactCompactRow
          key={artifact.id}
          artifact={artifact}
          agents={agents}
          showActor
          collisionPrefix={collisions.get(artifact.id)}
          actorLabel={actorLabel}
          active={activePath === artifact.logicalPath}
          selecting={selecting}
          selected={selected.has(artifact.id)}
          archived={archived}
          onOpen={(event, pin) => onOpen(artifact, event, pin)}
          onDismiss={() => onDismiss(artifact)}
          onReference={(ask) => onReference([artifact], ask)}
        />
      ))}
    </div>
  )
}
