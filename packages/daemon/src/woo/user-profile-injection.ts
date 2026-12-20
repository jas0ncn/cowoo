import type { MessageOrigin } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import {
  deriveLegacyProfileAudience,
  memoryPolicyForAudience,
  type MemoryAudience
} from '../memory/memory-audience.js'
import { buildMemoryProfileFingerprint } from '../memory/memory-profile-fingerprint.js'
import { wooPreferenceContext, readWooPreferences } from './woo-preferences.js'
import { UserProfileStore, type UserProfileSnapshot } from './user-profile-store.js'

export async function readTurnProfile(
  db: DatabaseSync,
  origin: MessageOrigin | undefined,
  woo: boolean,
  options?: { readonly audience?: MemoryAudience }
) {
  const audience = options?.audience ?? deriveLegacyProfileAudience(origin, woo)
  const policy = memoryPolicyForAudience(audience)
  const ownerSession = policy.allowProfile
  const snapshot: UserProfileSnapshot | null = policy.allowProfile
    ? await new UserProfileStore(db).readEffective({
        kind: policy.allowStructuredPreferences ? 'woo' : 'agent'
      })
    : null
  const userProfileSection = ownerSession
    ? formatUserProfileSection(snapshot, 'owner-session')
    : null
  const preferences = policy.allowStructuredPreferences ? readWooPreferences(db) : null
  const personal = preferences ? wooPreferenceContext(db) : null
  const structuredVersion = preferences ? `prefs:${preferences.revision}` : 'prefs:-'
  const profileVersion = ownerSession
    ? `${structuredVersion}|profile:${snapshot?.version ?? 'absent'}`
    : null
  const profileFingerprint = ownerSession
    ? buildMemoryProfileFingerprint({
        structured: preferences?.preferences ?? null,
        sharedProfile: snapshot?.content ?? null
      })
    : null

  return {
    audience,
    ownerSession,
    userProfileSection: [userProfileSection, personal].filter(Boolean).join('\n\n') || null,
    profileVersion,
    profileFingerprint
  }
}

export type ProfileAudience = 'owner-session' | 'collaborator-session'

const PROFILE_FENCE =
  "Owner profile below is read-only reference about how the user prefers to work. The user's current instruction, authorization, privacy and project safety boundaries always take precedence. This current profile snapshot supersedes any earlier profile text in this session or conversation history. Do not publish it to the team or group chats."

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
