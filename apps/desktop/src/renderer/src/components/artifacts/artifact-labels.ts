import { isThreadArchived } from '@cowoo/shared'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import type { TFunction } from 'i18next'
import type { ArtifactAuthorKind, ArtifactCategory } from '@cowoo/shared'

export type ArtifactActorLabel = (kind: ArtifactAuthorKind, agentId: string | null) => string

export function artifactCategoryLabel(t: TFunction, category: ArtifactCategory) {
  return t(`artifactCategories.${category}`)
}

export function useArtifactThreadContext(projectId: string | null, threadId: string | null) {
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId ?? ''] ?? EMPTY_AGENTS)
  const archived = useWorkspaceStore((s) =>
    isThreadArchived(s.threadsByProject[projectId ?? '']?.find(({ id }) => id === threadId))
  )
  return { agents, archived }
}
