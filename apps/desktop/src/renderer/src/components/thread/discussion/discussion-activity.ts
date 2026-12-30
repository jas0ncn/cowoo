import type { ThreadDiscussion } from '@cowoo/shared'

export function resolveParticipantActivity(
  agentId: string,
  streamingAnchors: readonly {
    readonly id: string
    readonly senderAgentId: string | null
    readonly steps: readonly { readonly kind: string; readonly status?: string }[]
  }[],
  waitingMessageIds: ReadonlySet<string>
): 'idle' | 'thinking' | 'working' | 'waiting' {
  const active = streamingAnchors.find((msg) => msg.senderAgentId === agentId)
  if (!active) return 'idle'
  if (waitingMessageIds.has(active.id)) return 'waiting'
  return active.steps.some((step) => step.kind === 'tool' && step.status === 'running')
    ? 'working'
    : 'thinking'
}

export function statusMeta(
  discussion: ThreadDiscussion,
  hasActiveParticipant: boolean,
  t: (key: string, fallback: string) => string
): { label: string; badgeClass: string } {
  if (discussion.status === 'closed')
    return {
      label: t('discussion.readOnly', 'Archived · Read-only'),
      badgeClass: 'bg-muted text-muted-foreground'
    }
  if (discussion.status === 'paused_guard') {
    return {
      label: t('discussion.statusPaused', 'Paused'),
      badgeClass: 'bg-status-attention/15 text-status-attention'
    }
  }
  if (discussion.waitingForHuman && !hasActiveParticipant) {
    return {
      label: t('discussion.statusWaiting', 'Waiting for you'),
      badgeClass: 'bg-status-attention/15 text-status-attention'
    }
  }
  return {
    label: t('discussion.statusOpen', 'Working'),
    badgeClass: 'bg-brand-soft text-brand-text'
  }
}
