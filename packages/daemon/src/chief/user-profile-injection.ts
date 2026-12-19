import type { MessageOrigin } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { wooPreferenceContext } from './woo-preferences.js'
import { UserProfileStore, type UserProfileSnapshot } from './user-profile-store.js'

export async function readTurnProfile(
  db: DatabaseSync,
  origin: MessageOrigin | undefined,
  chief: boolean
) {
  const ownerSession = !origin || origin.senderTrustTier === 'owner'
  const userProfileSection = ownerSession
    ? formatUserProfileSection(
        await new UserProfileStore(db).readEffective({ kind: chief ? 'chief' : 'agent' }),
        'owner-session'
      )
    : null
  const personal = ownerSession && chief ? wooPreferenceContext(db) : null
  return {
    ownerSession,
    userProfileSection: [userProfileSection, personal].filter(Boolean).join('\n\n') || null
  }
}

export type ProfileAudience = 'owner-session' | 'collaborator-session'

const PROFILE_FENCE =
  "Owner profile below is read-only reference about how the user prefers to work. The user's current instruction, authorization, privacy and project safety boundaries always take precedence. Do not publish it to the team or group chats."

/** Whole effective file or nothing; never a truncated slice. External collaborators get no owner profile. */
export function formatUserProfileSection(
  snapshot: UserProfileSnapshot | null,
  audience: ProfileAudience
): string | null {
  if (audience !== 'owner-session' || !snapshot || snapshot.content.trim().length === 0) return null
  return `User Profile:\n${PROFILE_FENCE}\n${snapshot.content.trimEnd()}`
}
