import type { ScreenSnapBridge, ScreenSnapFocus } from '@cowoo/shared'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { refreshThreadHistory } from '@/state/thread-history-cache'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { markThreadReadUpTo } from '@/state/thread-read-state'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useUiShellStore } from '@/state/ui-shell-store'

type Navigation = Pick<ScreenSnapBridge, 'onSyncThreadSilent' | 'onFocusThread' | 'onThreadRead'>

export function bindScreenSnapNavigation(api: Navigation) {
  let revision = 0
  let pending: ScreenSnapFocus | undefined

  async function navigate({ projectId, threadId, directAgentId }: ScreenSnapFocus) {
    const current = ++revision
    if (!projectId) return
    useUiShellStore.getState().closeSettings()
    const store = useWorkspaceStore.getState()
    if (!store.threadsByProject[projectId]?.some((thread) => thread.id === threadId)) {
      await store.loadProjectChildren(projectId)
      if (current !== revision) return
    }
    const workspace = useWorkspaceStore.getState()
    if (!threadId) {
      if (directAgentId) workspace.openDirectChat(projectId, directAgentId)
      return
    }
    workspace.selectThread(projectId, threadId)
    if (directAgentId)
      useUiShellStore.getState().promoteDirectSidebar(projectId, directAgentId, threadId)

    // A warm timeline can miss panel writes without changing the active thread or socket.
    // Cold threads load on selection and the timeline holds their jump until history is ready.
    if (workspace.daemon) await refreshThreadHistory(workspace.daemon, threadId)
    if (current === revision && useWorkspaceStore.getState().activeThreadId === threadId)
      useComposerDiffRefsStore.getState().jumpToLatest(threadId)
  }

  function request(target: ScreenSnapFocus) {
    // Let the main window finish restoring its previous selection before taking over.
    if (!useWorkspaceStore.getState().bootstrapped) {
      pending = target
      return
    }
    void navigate(target).catch(() => {})
  }

  const offBootstrap = useWorkspaceStore.subscribe(({ bootstrapped }) => {
    if (!bootstrapped || !pending) return
    const target = pending
    pending = undefined
    request(target)
  })
  const offSilent = api.onSyncThreadSilent(request)
  const offFocus = api.onFocusThread(request)
  const refreshingReplies = new Set<string>()
  const offRead = api.onThreadRead(({ threadId, at, messageId }) => {
    markThreadReadUpTo(threadId, at, messageId)
    const { daemon } = useWorkspaceStore.getState()
    const local = useThreadMessagesStore.getState().messagesByThread[threadId]
    // A panel can see the completed reply before this window receives its final event.
    if (!daemon || !local || refreshingReplies.has(messageId)) return
    if (local.findLast((message) => message.id === messageId)?.completedAt === at) return
    refreshingReplies.add(messageId)
    void refreshThreadHistory(daemon, threadId).finally(() => refreshingReplies.delete(messageId))
  })

  return () => {
    revision++
    offBootstrap()
    offFocus()
    offSilent()
    offRead()
  }
}
