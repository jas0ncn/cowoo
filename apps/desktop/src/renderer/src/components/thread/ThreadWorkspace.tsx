import { isThreadArchived } from '@cowoo/shared'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { composerDraftKey } from '@/state/composer-drafts'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useMarkVisibleThreadRead } from '@/state/thread-read-state'
import { ensureThreadHistory } from '@/state/thread-history-cache'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ArchivedThreadFooterBar } from './ArchivedThreadFooterBar'
import { ExternalSessionWorkspace } from './ExternalSessionWorkspace'
import { InteractionBannerDock } from './InteractionBannerDock'
import { MessageTimeline } from './MessageTimeline'
import { ThreadComposer } from './ThreadComposer'
import { WorkspaceDropOverlay } from './WorkspaceDropOverlay'
import { WorkspaceHeader } from './WorkspaceHeader'
import { appendComposerAttachmentFiles } from './use-composer-attachments'
import { useWorkspaceFileDrop } from './use-workspace-file-drop'

export function ThreadWorkspace() {
  const { t } = useTranslation()
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId)
  const activeThreadId = useWorkspaceStore((s) => s.activeThreadId)
  const activeExternalSession = useExternalSessionsStore((s) => s.activeExternalSession)
  useMarkVisibleThreadRead(activeProjectId, activeExternalSession ? null : activeThreadId)
  const activeThread = useWorkspaceStore((s) =>
    activeProjectId && activeThreadId
      ? (s.threadsByProject[activeProjectId]?.find((thread) => thread.id === activeThreadId) ??
        null)
      : null
  )
  const directAgent = useWorkspaceStore((s) => {
    if (!activeProjectId) return undefined
    const id =
      s.pendingDirectAgentId ??
      s.threadsByProject[activeProjectId]?.find((thread) => thread.id === activeThreadId)
        ?.directAgentId
    return s.agentsByProject[activeProjectId]?.find((a) => a.id === id)
  })
  const isArchivedTaskThread = Boolean(
    activeThread && !directAgent && isThreadArchived(activeThread)
  )
  const daemon = useWorkspaceStore((s) => s.daemon)
  const loadHandoffs = useThreadHandoffsStore((s) => s.loadHandoffs)
  const loadInteractions = useThreadInteractionsStore((s) => s.loadInteractions)
  const isSending = useThreadMessagesStore((s) =>
    activeThreadId ? Boolean(s.sendingByThread[activeThreadId]) : false
  )

  const draftKey =
    activeProjectId && (activeThreadId || directAgent)
      ? composerDraftKey(activeProjectId, activeThreadId ?? '', directAgent?.id)
      : null
  const dropEnabled =
    !activeExternalSession &&
    !isArchivedTaskThread &&
    directAgent?.archivedAt == null &&
    Boolean(activeProjectId) &&
    Boolean(activeThreadId || directAgent) &&
    Boolean(daemon)

  const onDropFiles = useCallback(
    (candidates: Parameters<typeof appendComposerAttachmentFiles>[1]) => {
      if (!draftKey) return
      void appendComposerAttachmentFiles(draftKey, candidates, (key, fallback, params) =>
        t(key, { defaultValue: fallback, ...params })
      )
    },
    [draftKey, t]
  )
  const { fileDragOver, dropHandlers } = useWorkspaceFileDrop({
    draftKey,
    enabled: dropEnabled,
    isSending,
    onDropFiles
  })

  useEffect(() => {
    if (daemon && activeThreadId) {
      void ensureThreadHistory(daemon, activeThreadId)
      void loadHandoffs(daemon, activeThreadId)
      void loadInteractions(daemon, activeThreadId)
    }
  }, [daemon, activeThreadId, loadHandoffs, loadInteractions])

  if (activeExternalSession) {
    return <ExternalSessionWorkspace />
  }

  return (
    <main className="@container flex min-w-0 flex-1 flex-col bg-background">
      <WorkspaceHeader
        directAgent={directAgent}
        projectId={activeProjectId}
        threadId={activeThreadId}
      />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" {...dropHandlers}>
        <WorkspaceDropOverlay visible={fileDragOver} />
        <MessageTimeline
          key={`timeline:${activeThreadId ?? ''}`}
          directAgent={directAgent}
          projectId={activeProjectId}
          threadId={activeThreadId}
        />
        {activeProjectId && activeThreadId && daemon && (
          <InteractionBannerDock projectId={activeProjectId} threadId={activeThreadId} />
        )}
        {directAgent?.archivedAt != null && (
          <p className="border-t border-border px-4 py-3 text-center text-sm text-muted-foreground">
            {t('agent.archived', 'Archived')}
          </p>
        )}
        {isArchivedTaskThread && activeThread && <ArchivedThreadFooterBar thread={activeThread} />}
        {!isArchivedTaskThread &&
          directAgent?.archivedAt == null &&
          activeProjectId &&
          daemon &&
          (activeThreadId || directAgent) && (
            <ThreadComposer
              key={`composer:${directAgent ? `${activeProjectId}/${directAgent.id}` : activeThreadId}`}
              directAgent={directAgent}
              projectId={activeProjectId}
              threadId={activeThreadId ?? ''}
            />
          )}
      </div>
    </main>
  )
}
