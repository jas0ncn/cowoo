import type { MessageOrigin } from '@cowoo/shared'
import { WOO_THREAD_ID } from '@cowoo/shared'
import type { MemoryReader } from './memory-reader.js'
import { localOwner } from './memory-reader.js'

export type MemoryInternalTask = 'patrol' | 'briefing' | 'report'

export type MemoryAudience =
  | { readonly kind: 'desktop-owner' }
  | { readonly kind: 'woo-owner' }
  | { readonly kind: 'woo-patrol'; readonly projectId?: string }
  | { readonly kind: 'woo-briefing'; readonly projectId?: string }
  | { readonly kind: 'woo-report'; readonly projectId?: string }
  | { readonly kind: 'private-inquiry'; readonly projectId: string; readonly agentId: string }
  | { readonly kind: 'project-agent'; readonly projectId: string; readonly agentId: string }
  | { readonly kind: 'external-collaborator'; readonly projectId: string; readonly agentId: string }
  | { readonly kind: 'unknown-external' }

export type MemoryAudienceKind = MemoryAudience['kind']

export interface MemoryAudiencePolicy {
  readonly allowProfile: boolean
  readonly allowStructuredPreferences: boolean
  readonly allowOwnMemories: boolean
  readonly allowSharedMemories: boolean
  readonly onlyShared: boolean
  readonly actor: MemoryReader
}

function agentAudience(
  kind: 'project-agent' | 'private-inquiry' | 'external-collaborator',
  projectId: string,
  agentId: string
) {
  return { kind, projectId, agentId } as const
}

export function deriveTurnAudience(input: {
  readonly threadId: string
  readonly projectId: string
  readonly agentId: string
  readonly origin?: Pick<MessageOrigin, 'senderTrustTier'>
  readonly privateInquiry: boolean
  readonly internalTask?: MemoryInternalTask
  readonly internalReport?: boolean
}): MemoryAudience {
  const woo = input.threadId === WOO_THREAD_ID
  if (input.origin) {
    const tier = input.origin.senderTrustTier
    if (tier !== 'owner' && tier !== 'collaborator') {
      return { kind: 'unknown-external' }
    }

    if (tier === 'collaborator') {
      return agentAudience('external-collaborator', input.projectId, input.agentId)
    }
  }

  if (input.privateInquiry) {
    return agentAudience('private-inquiry', input.projectId, input.agentId)
  }

  if (woo) {
    if (input.internalTask === 'briefing') {
      return { kind: 'woo-briefing' }
    }

    if (
      input.internalTask === 'report' ||
      (input.internalReport && input.internalTask !== 'patrol')
    ) {
      return { kind: 'woo-report' }
    }

    if (input.internalTask === 'patrol') {
      return { kind: 'woo-patrol' }
    }

    return { kind: 'woo-owner' }
  }

  return agentAudience('project-agent', input.projectId, input.agentId)
}

export function deriveLegacyProfileAudience(
  origin: Pick<MessageOrigin, 'senderTrustTier'> | undefined,
  woo: boolean
): MemoryAudience {
  if (origin) {
    if (origin.senderTrustTier === 'collaborator') {
      return agentAudience('external-collaborator', '', '')
    }

    if (origin.senderTrustTier !== 'owner') {
      return { kind: 'unknown-external' }
    }
  }

  if (woo) {
    return { kind: 'woo-owner' }
  }

  return agentAudience('project-agent', '', '')
}

export function memoryAudienceKey(audience: MemoryAudience): string {
  switch (audience.kind) {
    case 'woo-patrol':
    case 'woo-briefing':
    case 'woo-report':
      return [audience.kind, audience.projectId ?? ''].join(':')
    case 'private-inquiry':
    case 'project-agent':
    case 'external-collaborator':
      return [audience.kind, audience.projectId, audience.agentId].join(':')
    default:
      return audience.kind
  }
}

export function memoryPolicyForAudience(audience: MemoryAudience): MemoryAudiencePolicy {
  const denied = {
    allowProfile: false,
    allowStructuredPreferences: false,
    allowOwnMemories: false,
    allowSharedMemories: false,
    onlyShared: true,
    actor: { role: 'denied' }
  } satisfies MemoryAudiencePolicy

  switch (audience.kind) {
    case 'desktop-owner':
      return {
        allowProfile: true,
        allowStructuredPreferences: true,
        allowOwnMemories: true,
        allowSharedMemories: true,
        onlyShared: false,
        actor: { role: 'desktop', subject: localOwner }
      }
    case 'woo-owner':
      return {
        allowProfile: true,
        allowStructuredPreferences: true,
        allowOwnMemories: true,
        allowSharedMemories: true,
        onlyShared: false,
        actor: { role: 'woo' }
      }
    case 'woo-patrol':
      return {
        allowProfile: false,
        allowStructuredPreferences: false,
        allowOwnMemories: false,
        allowSharedMemories: true,
        onlyShared: true,
        actor: { role: 'woo', ...(audience.projectId ? { projectId: audience.projectId } : {}) }
      }
    case 'woo-briefing':
    case 'woo-report':
    case 'unknown-external':
      return denied
    case 'private-inquiry':
      return {
        allowProfile: false,
        allowStructuredPreferences: false,
        allowOwnMemories: true,
        allowSharedMemories: true,
        onlyShared: false,
        actor: {
          role: 'agent',
          agentId: audience.agentId,
          projectId: audience.projectId
        }
      }
    case 'project-agent':
      return {
        allowProfile: true,
        allowStructuredPreferences: false,
        allowOwnMemories: true,
        allowSharedMemories: true,
        onlyShared: false,
        actor: {
          role: 'agent',
          agentId: audience.agentId,
          projectId: audience.projectId
        }
      }
    case 'external-collaborator':
      return {
        allowProfile: false,
        allowStructuredPreferences: false,
        allowOwnMemories: false,
        allowSharedMemories: true,
        onlyShared: true,
        actor: {
          role: 'agent',
          agentId: audience.agentId,
          projectId: audience.projectId
        }
      }
  }
}

export function memoryAudienceAllowsLegacyResume(audience: MemoryAudience): boolean {
  return (
    audience.kind === 'woo-owner' ||
    audience.kind === 'project-agent' ||
    audience.kind === 'private-inquiry' ||
    audience.kind === 'desktop-owner'
  )
}
