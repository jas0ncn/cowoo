import { describe, expect, it } from 'vitest'
import { WOO_THREAD_ID } from '@cowoo/shared'
import {
  deriveLegacyProfileAudience,
  deriveTurnAudience,
  memoryAudienceAllowsLegacyResume,
  memoryAudienceKey,
  memoryPolicyForAudience
} from './memory-audience.js'

const base = {
  threadId: 'thread-1',
  projectId: 'project-a',
  agentId: 'agent-1',
  privateInquiry: false
}

describe('memory audience derivation', () => {
  it('distinguishes owner, background, inquiry, project agent and external trust', () => {
    expect(deriveTurnAudience({ ...base, threadId: WOO_THREAD_ID })).toEqual({
      kind: 'woo-owner'
    })
    expect(deriveTurnAudience({ ...base, threadId: WOO_THREAD_ID, internalReport: true })).toEqual({
      kind: 'woo-report'
    })
    expect(
      deriveTurnAudience({
        ...base,
        threadId: WOO_THREAD_ID,
        internalReport: true,
        internalTask: 'patrol'
      })
    ).toEqual({ kind: 'woo-patrol' })
    expect(
      deriveTurnAudience({
        ...base,
        threadId: WOO_THREAD_ID,
        internalReport: true,
        internalTask: 'briefing'
      })
    ).toEqual({ kind: 'woo-briefing' })
    expect(deriveTurnAudience({ ...base, privateInquiry: true })).toEqual({
      kind: 'private-inquiry',
      projectId: 'project-a',
      agentId: 'agent-1'
    })
    expect(
      deriveTurnAudience({
        ...base,
        origin: { senderTrustTier: 'collaborator' }
      })
    ).toEqual({
      kind: 'external-collaborator',
      projectId: 'project-a',
      agentId: 'agent-1'
    })
    expect(deriveTurnAudience({ ...base, origin: { senderTrustTier: 'owner' } })).toEqual({
      kind: 'project-agent',
      projectId: 'project-a',
      agentId: 'agent-1'
    })
    expect(deriveTurnAudience({ ...base, origin: {} })).toEqual({ kind: 'unknown-external' })
    expect(deriveLegacyProfileAudience({}, true)).toEqual({ kind: 'unknown-external' })
  })

  it('fails closed for unknown, briefing and report audiences while isolating session keys', () => {
    const unknown = memoryPolicyForAudience({ kind: 'unknown-external' })
    expect(unknown.actor).toEqual({ role: 'denied' })
    expect(unknown.allowProfile).toBe(false)
    expect(unknown.allowOwnMemories).toBe(false)
    expect(unknown.allowSharedMemories).toBe(false)
    expect(memoryPolicyForAudience({ kind: 'woo-briefing' }).allowSharedMemories).toBe(false)
    expect(memoryPolicyForAudience({ kind: 'woo-report' }).allowOwnMemories).toBe(false)

    const collaborator = memoryPolicyForAudience({
      kind: 'external-collaborator',
      projectId: 'project-a',
      agentId: 'agent-1'
    })
    expect(collaborator.onlyShared).toBe(true)
    expect(collaborator.allowOwnMemories).toBe(false)
    expect(collaborator.allowProfile).toBe(false)

    expect(memoryAudienceKey({ kind: 'woo-owner' })).not.toBe(
      memoryAudienceKey({ kind: 'woo-patrol' })
    )
    expect(
      memoryAudienceKey({ kind: 'project-agent', projectId: 'project-a', agentId: 'agent-1' })
    ).not.toBe(
      memoryAudienceKey({
        kind: 'external-collaborator',
        projectId: 'project-a',
        agentId: 'agent-1'
      })
    )
    expect(memoryAudienceAllowsLegacyResume({ kind: 'woo-owner' })).toBe(true)
    expect(
      memoryAudienceAllowsLegacyResume({
        kind: 'external-collaborator',
        projectId: 'project-a',
        agentId: 'agent-1'
      })
    ).toBe(false)
  })
})
