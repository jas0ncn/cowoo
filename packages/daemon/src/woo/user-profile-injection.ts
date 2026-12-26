import type { MessageOrigin } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import {
  deriveLegacyProfileAudience,
  memoryPolicyForAudience,
  type MemoryAudience
} from '../memory/memory-audience.js'
import type { MemoryExposure } from '../memory/memory-context-types.js'
import { buildMemoryProfileFingerprint } from '../memory/memory-profile-fingerprint.js'
import { globalHabitLines } from '../memory/work-habits.js'
import { teamProfile } from '../memory/team-profile.js'
import { hashText } from '../memory/user-profile-renderer.js'
import { readEffectiveUserProfile } from '../memory/user-profile-store.js'
import { wooPreferenceContext, readWooPreferences } from './woo-preferences.js'
import type { UserProfileSnapshot } from './user-profile-store.js'

export async function readTurnProfile(
  db: DatabaseSync,
  origin: MessageOrigin | undefined,
  woo: boolean,
  options?: { readonly audience?: MemoryAudience; readonly now?: number; readonly prompt?: string }
) {
  const audience = options?.audience ?? deriveLegacyProfileAudience(origin, woo)
  const policy = memoryPolicyForAudience(audience)
  const ownerSession = policy.allowProfile
  const preferences = policy.allowStructuredPreferences ? readWooPreferences(db) : null
  const effective =
    audience.kind === 'woo-owner' ? readEffectiveUserProfile(db, options?.now ?? Date.now()) : null
  const profileSection = formatDistilledProfile(effective?.markdown ?? null)
  const personal = preferences
    ? wooPreferenceContext(db, { includeValues: !effective, prompt: options?.prompt })
    : null
  const team =
    audience.kind === 'project-agent' && !origin && !woo && audience.projectId && audience.agentId
      ? teamProfile(db, audience.projectId, audience.agentId, options?.now ?? Date.now())
      : null
  const habits =
    audience.kind === 'woo-owner' ? globalHabitLines(db, options?.now ?? Date.now()) : []
  const userProfileSection =
    [profileSection, personal, team, ...habits].filter(Boolean).join('\n\n') || null
  const structuredVersion = preferences ? `prefs:${preferences.revision}` : 'prefs:-'
  const profileVersion = habits.length
    ? 'woo:' + hashText(userProfileSection!)
    : team
      ? 'team:' + hashText(team)
      : ownerSession
        ? `${structuredVersion}|profile:${
            effective ? `${effective.revision}:${effective.contentHash.slice(0, 16)}` : 'absent'
          }`
        : null
  const profileFingerprint = ownerSession
    ? buildMemoryProfileFingerprint({
        structured: preferences?.preferences ?? null,
        sharedProfile: team ?? [...(effective?.itemLines ?? []), ...habits].join('\n')
      })
    : null
  const profileExposures: readonly MemoryExposure[] = effective?.exposures ?? []

  return {
    audience,
    ownerSession,
    userProfileSection,
    profileVersion,
    profileFingerprint,
    profileExposures
  }
}

export type ProfileAudience = 'owner-session' | 'collaborator-session'

const PROFILE_FENCE =
  "Owner profile below is read-only reference about how the user prefers to work. The user's current instruction, authorization, privacy and project safety boundaries always take precedence. This current profile snapshot supersedes any earlier profile text in this session or conversation history. Do not publish it to the team or group chats."

export function formatDistilledProfile(markdown: string | null): string | null {
  if (!markdown || markdown.trim().length === 0) return null
  return `User Profile:\n${PROFILE_FENCE}\n${markdown.trimEnd()}`
}

/** Whole effective file or nothing; never a truncated slice. External collaborators get no owner profile. */
export function formatUserProfileSection(
  snapshot: UserProfileSnapshot | null,
  audience: ProfileAudience
): string | null {
  if (audience !== 'owner-session' || !snapshot || snapshot.content.trim().length === 0) {
    return null
  }
  return `User Profile:\n${PROFILE_FENCE}\n${snapshot.content.trimEnd()}`
}
