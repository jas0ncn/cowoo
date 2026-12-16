import { useEffect } from 'react'
import { messageAgentMentions, type ScreenSnapFocus, type ScreenSnapTarget } from '@cowoo/shared'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { markThreadReadUpTo } from '@/state/thread-read-state'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useUiShellStore } from '@/state/ui-shell-store'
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
    let navigation = 0
    function navigateToThread({ projectId, threadId, directAgentId }: ScreenSnapFocus) {
      const revision = ++navigation
      useUiShellStore.getState().closeSettings()
      if (!projectId) return
      void (async () => {
        const store = useWorkspaceStore.getState()
        if (!store.daemon) await store.bootstrap()
        if (revision !== navigation) return
        const threads = useWorkspaceStore.getState().threadsByProject[projectId]
        if (!threads?.some((thread) => thread.id === threadId))
          await useWorkspaceStore.getState().loadProjectChildren(projectId)
        if (revision !== navigation) return
        const current = useWorkspaceStore.getState()
        if (threadId) {
          current.selectThread(projectId, threadId)
          useComposerDiffRefsStore.getState().jumpToLatest(threadId)
          if (directAgentId)
            useUiShellStore.getState().promoteDirectSidebar(projectId, directAgentId, threadId)
        } else if (directAgentId) {
          current.openDirectChat(projectId, directAgentId)
        }
      })().catch(() => {})
    }
    const offSilent = api.onSyncThreadSilent(navigateToThread)
    const offFocus = api.onFocusThread(navigateToThread)
    const offRead = api.onThreadRead(({ threadId, at, messageId }) =>
      markThreadReadUpTo(threadId, at, messageId)
    )
    return () => {
      unsubscribe()
      unsubscribeMessages()
      navigation++
      offFocus()
      offSilent()
      offRead()
    }
  }, [])
  return null
}
