import { createHash } from 'node:crypto'
import {
  USER_PROFILE_SECTION_IDS,
  UserProfileManifestSchema,
  type UserProfileManifest,
  type UserProfileSectionId,
  type WooPreferences
} from '@cowoo/shared'
import { measureUserProfile, normalizeProfileText } from '../woo/user-profile-limits.js'

export const USER_PROFILE_DEBOUNCE_MS = 4 * 60 * 60 * 1000
export const USER_PROFILE_MAINTENANCE_MS = 5 * 60 * 1000
export const PROFILE_INPUT_MAX_MEMORIES = 120
export const PROFILE_INPUT_MAX_CHARS = 12_000
export const PROFILE_ITEM_MAX_CHARS = 400
export const PROFILE_MAX_ITEMS = 30
export const PROFILE_MERGE_MAX_ITEMS = 60
export const PROFILE_MERGE_MAX_CHARS = 8_000

const SECTION_HEADINGS: Record<UserProfileSectionId, string> = {
  identity: 'Identity',
  work_style: 'Work Style',
  communication: 'Communication',
  preferences: 'Long-Term Preferences',
  constraints: 'Constraints',
  other: 'Other'
}

export const EMPTY_USER_PROFILE_MANIFEST: UserProfileManifest = { sections: [] }

export function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function parseUserProfileManifest(raw: string): UserProfileManifest {
  try {
    return UserProfileManifestSchema.parse(JSON.parse(raw))
  } catch {
    return EMPTY_USER_PROFILE_MANIFEST
  }
}

export function orderedManifest(manifest: UserProfileManifest): UserProfileManifest {
  const sections = USER_PROFILE_SECTION_IDS.flatMap((id) => {
    const section = manifest.sections.find((item) => item.id === id)
    return section && section.items.length > 0 ? [section] : []
  })
  return { sections }
}

export function manifestItemTexts(manifest: UserProfileManifest): string[] {
  return manifest.sections.flatMap((section) => section.items.map((item) => item.text))
}

function renderPreferences(preferences: WooPreferences | null): string[] {
  if (!preferences) return []
  const rows: Array<[string, string]> = [
    ['Name', preferences.name],
    ['Work style', preferences.workStyle],
    ['Temperament', preferences.temperament],
    ['Reply format', preferences.replyFormat],
    ['Tone', preferences.tone],
    ['About', preferences.about.replace(/\s+/g, ' ')]
  ]
  return rows
    .filter(([, value]) => value.trim().length > 0)
    .map(([label, value]) => `- ${label}: ${value.trim()}`)
}

export function renderUserProfileMarkdown(
  preferences: WooPreferences | null,
  manifest: UserProfileManifest
): string {
  const sections: string[] = []
  const basics = renderPreferences(preferences)
  if (basics.length > 0) sections.push(['## Basics', ...basics].join('\n'))
  for (const section of orderedManifest(manifest).sections) {
    sections.push(
      [`## ${SECTION_HEADINGS[section.id]}`, ...section.items.map((item) => `- ${item.text}`)].join(
        '\n'
      )
    )
  }
  if (sections.length === 0) return ''
  return normalizeProfileText(`# User Profile\n\n${sections.join('\n\n')}\n`)
}

export function isUserProfileWithinLimits(markdown: string): boolean {
  return !measureUserProfile(markdown).overLimit
}

export function uniqueSourceIds(manifest: UserProfileManifest): string[] {
  return [
    ...new Set(
      manifest.sections.flatMap((section) =>
        section.items.flatMap((item) => item.sources.map((source) => source.id))
      )
    )
  ]
}
