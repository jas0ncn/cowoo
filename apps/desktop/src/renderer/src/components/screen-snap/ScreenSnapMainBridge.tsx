import { useEffect } from 'react'
import { messageAgentMentions, type ScreenSnapTarget } from '@cowoo/shared'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { bindScreenSnapNavigation } from './screen-snap-navigation'
import { useQuickAskActivity } from './use-quick-ask-activity'

export function ScreenSnapMainBridge() {
  useQuickAskActivity(window.cowooDesktop?.screenSnap)
  useEffect(() => {
    const api = window.cowooDesktop?.screenSnap
    if (!api) return
    let previous = ''
    const sync = () => {
      const {
        activeProjectId,
        activeThreadId,
        pendingDirectAgentId,
        threadsByProject,
        projects,
        agentsByProject
      } = useWorkspaceStore.getState()
      const project = projects.find(({ id }) => id === activeProjectId)
      const thread =
        project && threadsByProject[project.id]?.find(({ id }) => id === activeThreadId)
      const agents = project && agentsByProject[project.id]
      const messages =
        activeThreadId && useThreadMessagesStore.getState().messagesByThread[activeThreadId]
      const last = messages
        ? messages.findLast((message) => message.senderType === 'user')
        : undefined
      const mention =
        last &&
        agents &&
        messageAgentMentions(
          last.content,
          agents.map(({ name }) => name)
        )[0]?.name
      const lastAddressed =
        agents &&
        agents.find(
          ({ name, archivedAt }) =>
            archivedAt == null && name.toLowerCase() === mention?.toLowerCase()
        )
      const agentId =
        pendingDirectAgentId ??
        thread?.directAgentId ??
        lastAddressed?.id ??
        project?.managerAgentId
      const target: ScreenSnapTarget | null =
        project && agentId ? { kind: 'agent', projectId: project.id, agentId } : null
      const serialized = JSON.stringify(target)
      if (serialized !== previous) {
        previous = serialized
        void api.syncWorkspaceContext(target)
      }
    }
    const unsubscribe = useWorkspaceStore.subscribe(sync)
    const unsubscribeMessages = useThreadMessagesStore.subscribe(sync)
    sync()
    const offNavigation = bindScreenSnapNavigation(api)
    return () => {
      unsubscribe()
      unsubscribeMessages()
      offNavigation()
    }
  }, [])
  return null
}
