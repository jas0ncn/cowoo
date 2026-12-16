import { readAvatarAppearance, type Agent, type ScreenSnapBridge, type Thread } from '@cowoo/shared'

export async function registerQuickAskSession(
  api: ScreenSnapBridge,
  thread: Thread,
  agent: Agent,
  draft: string,
  startedAt: number,
  submitId: number
) {
  await api
    .registerSession(submitId, {
      threadId: thread.id,
      projectId: thread.projectId,
      agentId: agent.id,
      agentName: agent.name,
      agentScope: agent.scope,
      avatar: readAvatarAppearance(agent.config?.avatar, agent.id),
      directAgentId: thread.directAgentId ?? undefined,
      status: 'working',
      unreadCount: 0,
      previewText: draft.trim().slice(0, 120),
      startedAt,
      updatedAt: Date.now()
    })
    .catch(() => {})
}
