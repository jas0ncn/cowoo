import type { UserProfileManifest, UserProfileProgress, WooPreferences } from '@cowoo/shared'
import {
  buildUserProfileManifest,
  manifestCandidateItems,
  UserProfileDistillError
} from './user-profile-output.js'
import {
  buildUserProfileMergePrompt,
  buildUserProfilePrompt,
  type ProfileMergeItem
} from './user-profile-prompt.js'
import { PROFILE_MERGE_MAX_CHARS, PROFILE_MERGE_MAX_ITEMS } from './user-profile-renderer.js'
import { profileLanguage } from './user-profile-language.js'
import type { ProfileInputSnapshot } from './user-profile-sources.js'

export interface ProfileDistillationInput {
  readonly snapshot: ProfileInputSnapshot
  readonly habits?: readonly string[]
  readonly preferences: WooPreferences | null
  readonly model: (prompt: string, signal: AbortSignal) => Promise<unknown>
  readonly signal: AbortSignal
  readonly onProgress?: (progress: UserProfileProgress) => void
}

function splitMergeGroups(items: readonly ProfileMergeItem[]): ProfileMergeItem[][] {
  const groups: ProfileMergeItem[][] = []
  let group: ProfileMergeItem[] = []
  let chars = 0
  for (const item of items) {
    if (
      group.length > 0 &&
      (group.length >= PROFILE_MERGE_MAX_ITEMS ||
        chars + item.text.length > PROFILE_MERGE_MAX_CHARS)
    ) {
      groups.push(group)
      group = []
      chars = 0
    }
    group.push(item)
    chars += item.text.length
  }
  if (group.length > 0) groups.push(group)
  return groups
}

export async function distillUserProfile(
  input: ProfileDistillationInput
): Promise<UserProfileManifest> {
  const { snapshot, preferences, model, signal, onProgress } = input
  const batches = snapshot.batches
  if (batches.length === 0) return { sections: [] }
  const language = profileLanguage(snapshot.memories)
  const context = { outputLanguage: language, habits: input.habits, preferences }
  if (batches.length === 1) {
    onProgress?.({ phase: 'map', completed: 0, total: 1 })
    const output = await model(
      buildUserProfilePrompt({
        ...context,
        memories: batches[0]!
      }),
      signal
    )
    signal.throwIfAborted()
    onProgress?.({ phase: 'map', completed: 1, total: 1 })
    return buildUserProfileManifest(output, snapshot.memories, preferences)
  }
  const memoriesById = new Map(snapshot.memories.map((memory) => [memory.id, memory]))
  function mergeSources(group: ProfileMergeItem[]) {
    return [...new Set(group.flatMap((item) => item.sources))].map((id) => memoriesById.get(id)!)
  }
  const candidates: ProfileMergeItem[] = []
  for (const [index, batch] of batches.entries()) {
    signal.throwIfAborted()
    onProgress?.({ phase: 'map', completed: index, total: batches.length })
    const output = await model(
      buildUserProfilePrompt({
        ...context,
        memories: batch
      }),
      signal
    )
    signal.throwIfAborted()
    const partial = buildUserProfileManifest(output, batch, null, { intermediate: true })
    candidates.push(...manifestCandidateItems(partial))
    onProgress?.({ phase: 'map', completed: index + 1, total: batches.length })
  }
  for (let round = 0; round < 8; round++) {
    if (!candidates.length) return { sections: [] }
    const groups = splitMergeGroups(candidates)
    if (groups.length === 1) {
      onProgress?.({ phase: 'reduce', completed: 0, total: 1 })
      const output = await model(buildUserProfileMergePrompt(groups[0]!, language), signal)
      signal.throwIfAborted()
      onProgress?.({ phase: 'reduce', completed: 1, total: 1 })
      return buildUserProfileManifest(output, mergeSources(groups[0]!), preferences)
    }
    const next: ProfileMergeItem[] = []
    for (const [index, group] of groups.entries()) {
      signal.throwIfAborted()
      onProgress?.({ phase: 'reduce', completed: index, total: groups.length })
      const output = await model(buildUserProfileMergePrompt(group, language), signal)
      signal.throwIfAborted()
      const partial = buildUserProfileManifest(output, mergeSources(group), null, {
        intermediate: true
      })
      next.push(...manifestCandidateItems(partial))
      onProgress?.({ phase: 'reduce', completed: index + 1, total: groups.length })
    }
    if (!next.length) return { sections: [] }
    candidates.splice(0, candidates.length, ...next)
  }
  throw new UserProfileDistillError('merge_failed')
}
