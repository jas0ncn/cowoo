import type { ConnectorChannelBinding, ConnectorProviderOverview, Thread } from '@cowoo/shared'

export type ThreadFeishuBinding =
  | { readonly kind: 'none' }
  | { readonly kind: 'standalone' | 'topic'; readonly binding: ConnectorChannelBinding }

export function resolveThreadFeishuBinding(
  overview: Pick<ConnectorProviderOverview, 'bindings' | 'topicLinkedThreadIds'> | undefined,
  thread: Pick<Thread, 'id' | 'projectId'>
): ThreadFeishuBinding {
  const standalone = overview?.bindings.find(
    (binding) => binding.scope === 'thread' && binding.threadId === thread.id
  )
  if (standalone) return { kind: 'standalone', binding: standalone }

  if (overview?.topicLinkedThreadIds.includes(thread.id)) {
    const topic = overview.bindings.find(
      (binding) => binding.scope === 'project' && binding.projectId === thread.projectId
    )
    if (topic) return { kind: 'topic', binding: topic }
  }

  return { kind: 'none' }
}

export function hasReadyFeishuBot(overview: ConnectorProviderOverview | undefined): boolean {
  return [overview?.defaultBot, ...(overview?.agentBots ?? [])].some(
    (bot) => bot?.enabled && bot.missingRequiredScopes.length === 0
  )
}
