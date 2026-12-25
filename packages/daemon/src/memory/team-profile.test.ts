import { it, expect } from 'vitest'
import { memoryFixture } from './memory-fixture.test-support.js'
import { readTurnProfile } from '../woo/user-profile-injection.js'
import { profileFingerprintRemoved } from './memory-profile-fingerprint.js'
import { estimateMemoryTokens } from './memory-context-types.js'

it('projects only permitted collaboration settings and invalidates removed lines', async () => {
  const f = memoryFixture()
  try {
    f.db
      .prepare('UPDATE woo_preferences SET preferences_json=?')
      .run(
        JSON.stringify({
          name: 'Alex',
          about: 'PRIVATE_SENTINEL',
          workStyle: 'builder',
          temperament: 'curious',
          replyFormat: 'steps',
          tone: 'warm'
        })
      )
    f.db.exec("UPDATE projects SET manager_agent_id='local' WHERE id='a'")
    const read = (agentId: string) =>
      readTurnProfile(f.db, undefined, false, {
        audience: { kind: 'project-agent', agentId, projectId: 'a' }
      })
    const before = await read('global')
    expect(before.userProfileSection).toContain('steps')
    expect(before.userProfileSection).not.toContain('PRIVATE_SENTINEL')
    expect(estimateMemoryTokens(before.userProfileSection!)).toBeLessThanOrEqual(400)
    expect((await read('missing')).userProfileSection).toBeNull()
    expect(
      (
        await readTurnProfile(f.db, undefined, false, {
          audience: { kind: 'private-inquiry', agentId: 'local', projectId: 'a' }
        })
      ).userProfileSection
    ).toBeNull()
    f.db.exec("INSERT INTO profile_choices VALUES('settings','lead',1)")
    const after = await read('global')
    expect(after.userProfileSection).toBeNull()
    expect(profileFingerprintRemoved(before.profileFingerprint!, after.profileFingerprint)).toBe(
      true
    )
    expect((await read('local')).userProfileSection).toContain('steps')
  } finally {
    f.database.close()
  }
})
