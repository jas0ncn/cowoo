import {
  UserProfileManifestSchema,
  type UserProfileManifest,
  type WooPreferences
} from '@cowoo/shared'
import { containsCredential } from '../woo/profile-file-access.js'
import { sensitiveFact, temporary, unsafeMemory } from '../woo/learning-evidence.js'
import { ProfileModelOutputSchema } from './user-profile-prompt.js'
import {
  PROFILE_MAX_ITEMS,
  isUserProfileWithinLimits,
  orderedManifest,
  renderUserProfileMarkdown
} from './user-profile-renderer.js'
import type { GeneralProfileMemory } from './user-profile-sources.js'

export class UserProfileDistillError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'UserProfileDistillError'
  }
}

function safeItemText(text: string): boolean {
  return (
    !containsCredential(text) && !unsafeMemory(text) && !sensitiveFact(text) && !temporary(text)
  )
}

export function buildUserProfileManifest(
  output: unknown,
  memories: readonly GeneralProfileMemory[],
  preferences: WooPreferences | null,
  options: { readonly intermediate?: boolean } = {}
): UserProfileManifest {
  let parsed: ReturnType<typeof ProfileModelOutputSchema.parse>
  try {
    parsed = ProfileModelOutputSchema.parse(output)
  } catch {
    throw new UserProfileDistillError('invalid_output')
  }
  const byId = new Map(memories.map((memory) => [memory.id, memory]))
  const sectionIds = new Set<string>()
  const seenTexts = new Set<string>()
  let totalItems = 0
  const sections = parsed.sections.flatMap((section) => {
    if (sectionIds.has(section.id)) throw new UserProfileDistillError('invalid_output')
    sectionIds.add(section.id)
    const items = section.items.flatMap((item) => {
      if (!safeItemText(item.text)) throw new UserProfileDistillError('unsafe_content')
      const key = item.text.trim().toLowerCase().replace(/\s+/g, ' ')
      if (seenTexts.has(key)) return []
      const sources = new Map<string, { id: string; revision: number; hash: string }>()
      for (const sourceId of item.sources) {
        const memory = byId.get(sourceId)
        if (!memory) throw new UserProfileDistillError('invalid_source')
        sources.set(sourceId, {
          id: memory.id,
          revision: memory.revision,
          hash: memory.hash
        })
      }
      if (sources.size === 0 || sources.size > 5)
        throw new UserProfileDistillError('invalid_source')
      totalItems++
      if (totalItems > PROFILE_MAX_ITEMS) throw new UserProfileDistillError('over_limit')
      seenTexts.add(key)
      return [{ text: item.text.trim(), sources: [...sources.values()] }]
    })
    return items.length > 0 ? [{ id: section.id, items }] : []
  })
  const manifest = orderedManifest(UserProfileManifestSchema.parse({ sections }))
  if (!options.intermediate) {
    const markdown = renderUserProfileMarkdown(preferences, manifest)
    if (!isUserProfileWithinLimits(markdown)) throw new UserProfileDistillError('over_limit')
  }
  return manifest
}

export function manifestCandidateItems(
  manifest: UserProfileManifest
): Array<{ text: string; sources: string[] }> {
  return manifest.sections.flatMap((section) =>
    section.items.map((item) => ({
      text: item.text,
      sources: item.sources.map((source) => source.id)
    }))
  )
}
