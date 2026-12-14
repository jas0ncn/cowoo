import type { MessageOrigin } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { UserProfileStore, type UserProfileSnapshot } from './user-profile-store.js'

export async function readTurnProfile(
  paths: CowooPaths,
  origin: MessageOrigin | undefined,
  chief: boolean
) {
  const ownerSession = !origin || origin.senderTrustTier === 'owner'
  const userProfileSection = ownerSession
    ? formatUserProfileSection(
        await new UserProfileStore(paths).readEffective({ kind: chief ? 'chief' : 'agent' }),
        'owner-session'
      )
    : null
  return { ownerSession, userProfileSection }
}

export type ProfileAudience = 'owner-session' | 'collaborator-session'

const PROFILE_FENCE =
  "Owner profile (USER.md) below is read-only reference about how the user prefers to work. The user's current instruction, authorization, privacy and project safety boundaries always take precedence. Do not publish it to the team or group chats."

/** Whole effective file or nothing; never a truncated slice. External collaborators get no owner profile. */
export function formatUserProfileSection(
  snapshot: UserProfileSnapshot | null,
  audience: ProfileAudience
): string | null {
  if (audience !== 'owner-session' || !snapshot || snapshot.content.trim().length === 0) return null
  return `User Profile (USER.md):\n${PROFILE_FENCE}\n${snapshot.content.trimEnd()}`
}
