import { isThreadArchived, mentionToken, workspaceMentions } from '@cowoo/shared'
import { composerDraftKey, readComposerDraft, writeComposerDraft } from '@/state/composer-drafts'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { useWorkspaceStore } from '@/state/workspace-store'

export function addArtifactReferences(
  projectId: string,
  threadId: string,
  paths: readonly string[],
  ask: boolean
) {
  const state = useWorkspaceStore.getState()
  const thread = state.threadsByProject[projectId]?.find(({ id }) => id === threadId)
  if (!thread || isThreadArchived(thread)) return
  const key = composerDraftKey(projectId, threadId, thread.directAgentId ?? undefined)
  const draft = readComposerDraft(key)
  const existing = new Set(
    [...workspaceMentions(draft)].flatMap(({ mention }) =>
      mention.kind === 'file' ? [mention.path] : []
    )
  )
  const tokens = [...new Set(paths)]
    .filter((path) => !existing.has(path))
    .map((path) => mentionToken({ kind: 'file', path }))
  if (tokens.length)
    writeComposerDraft(key, [draft.trimEnd(), ...tokens].filter(Boolean).join(' ') + ' ')
  if (ask) useComposerDiffRefsStore.getState().requestComposerFocus(key)
}
