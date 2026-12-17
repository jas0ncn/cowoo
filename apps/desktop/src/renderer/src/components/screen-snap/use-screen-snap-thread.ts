import {
  type DaemonRuntimeInfo,
  type DaemonWsEvent,
  type ScreenSnapTarget,
  type ScreenSnapSessionState,
  type Thread
} from '@cowoo/shared'
import { useCallback, useEffect, useState } from 'react'
import { useDaemonWebSocket } from '@/app-shell/use-daemon-websocket'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { EMPTY_MESSAGES, useThreadMessagesStore } from '@/state/thread-messages-store'
import { useScreenSnapReadWatermark } from './use-screen-snap-read-watermark'
import { deleteAttachmentOrphans } from '@/components/thread/composer-attachment-upload'
import { registerQuickAskSession } from './register-quick-ask-session'
import { uploadScreenSnapCapture } from './upload-screen-snap-capture'
import {
  findScreenSnapTarget,
  resolveDefaultScreenSnapTarget,
  screenSnapMessageContent,
  pickGroupRecipient,
  type ScreenSnapProject
} from './resolve-snap-target'
import { loadScreenSnapRoster } from './screen-snap-roster'

export function useScreenSnapThread(state: ScreenSnapSessionState | undefined) {
  const mode = state?.mode
  const api = window.cowooDesktop?.screenSnap
  const [daemon, setDaemon] = useState<DaemonRuntimeInfo | null>(null)
  const [roster, setRoster] = useState<ScreenSnapProject[]>([])
  const [target, setTarget] = useState<ScreenSnapTarget | null>(null)
  const [loading, setLoading] = useState(true)
  const recalled = state?.recentSessions.find(({ threadId }) => threadId === state.activeReplyId)
  const recalledId = recalled?.threadId
  const resolved = findScreenSnapTarget(target, roster)
  const threadId = resolved?.thread?.id
  const messages = useThreadMessagesStore(
    (s) => (threadId ? s.messagesByThread[threadId] : null) ?? EMPTY_MESSAGES
  )
  const streaming = useThreadMessagesStore(
    (s) => (threadId ? s.streamingByThread[threadId] : null) ?? EMPTY_MESSAGES
  )

  const open = Boolean(mode && mode !== 'idle')
  useEffect(() => {
    if (!api || !open) return
    let active = true
    setLoading(true)
    void (async () => {
      const connection = await window.cowooDesktop!.getDaemonConnection()
      const [settings, context, projects] = await Promise.all([
        api.getSettings(),
        api.getWorkspaceContext(),
        loadScreenSnapRoster(connection)
      ])
      if (!active) return
      setDaemon(connection)
      useWorkspaceStore.setState({ daemon: connection })
      setRoster(projects)
      setTarget(resolveDefaultScreenSnapTarget(settings.settings, context, projects))
    })()
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [api, open])

  const onBatch = useCallback((events: readonly DaemonWsEvent[]) => {
    useThreadMessagesStore.getState().applyDaemonEventsBatch(events)
    for (const event of events) {
      if (event.kind === 'thread_updated') {
        const thread = event.thread
        setRoster((items) =>
          items.map((entry) =>
            entry.project.id === thread.projectId
              ? {
                  ...entry,
                  threads: [thread, ...entry.threads.filter(({ id }) => id !== thread.id)]
                }
              : entry
          )
        )
      }
    }
  }, [])
  useDaemonWebSocket(open ? daemon : null, onBatch)
  useEffect(() => {
    // The panel has its own renderer store. Reconnect must rehydrate its selected thread.
    useWorkspaceStore.setState({ activeThreadId: open ? (threadId ?? null) : null })
    if (daemon && threadId && open)
      void useThreadMessagesStore.getState().loadMessages(daemon, threadId)
  }, [daemon, threadId, open])

  useEffect(() => {
    if (!recalled || !open) return
    setTarget(
      recalled.directAgentId
        ? { kind: 'agent', projectId: recalled.projectId, agentId: recalled.directAgentId }
        : {
            kind: 'thread',
            projectId: recalled.projectId,
            agentId: recalled.agentId,
            threadId: recalled.threadId
          }
    )
  }, [recalledId, state?.recallSequence, loading, open])

  useScreenSnapReadWatermark(mode === 'chatting' ? threadId : undefined, messages)

  function selectTarget(next: ScreenSnapTarget) {
    setTarget(next)
    void api?.setSettings({ lastTarget: next }).catch(() => {})
  }

  async function submit(
    draft: string,
    stage: ScreenSnapSessionState['stage'],
    submitId: number,
    prepareSignal: AbortSignal
  ) {
    if (!api || !daemon || !target || !resolved) return
    const { agent, project, teammates } = resolved
    let thread = resolved.thread
    if (!thread) {
      const response = await daemonFetch<{ thread: Thread }>(
        daemon,
        `/api/projects/${project.id}/agents/${agent.id}/direct-thread`,
        { method: 'POST', signal: prepareSignal }
      )
      prepareSignal.throwIfAborted()
      thread = response.thread
      const created = thread
      setRoster((items) =>
        items.map((entry) =>
          entry.project.id === project.id
            ? {
                ...entry,
                threads: [created, ...entry.threads.filter(({ id }) => id !== created.id)]
              }
            : entry
        )
      )
    }

    const attachments = await uploadScreenSnapCapture(api, daemon, thread.id, stage, prepareSignal)
    if (prepareSignal.aborted) {
      await deleteAttachmentOrphans(
        daemon,
        thread.id,
        attachments.map(({ id }) => id),
        AbortSignal.timeout(1500)
      )
      return
    }
    const history = useThreadMessagesStore.getState().messagesByThread[thread.id] ?? messages
    const recipient = thread.directAgentId
      ? agent
      : (pickGroupRecipient(draft, history, teammates, project) ?? agent)
    const screenContext = stage
      ? { ...stage.context, ...(attachments[0] && { attachmentId: attachments[0].id }) }
      : undefined
    const store = useThreadMessagesStore.getState()
    store.retainHistory(thread.id)
    const startedAt = Date.now()
    const sent = await store.sendMessage(
      daemon,
      thread.id,
      recipient.id,
      screenSnapMessageContent(draft, thread, recipient, teammates),
      undefined,
      attachments,
      undefined,
      undefined,
      undefined,
      screenContext,
      AbortSignal.timeout(20_000)
    )
    if (!sent) {
      await deleteAttachmentOrphans(
        daemon,
        thread.id,
        attachments.map(({ id }) => id),
        AbortSignal.timeout(1500)
      )
      return
    }
    const destination = {
      projectId: project.id,
      threadId: thread.id,
      directAgentId: thread.directAgentId ?? undefined
    }
    void api.syncMainSession(destination).catch(() => {})
    await registerQuickAskSession(api, thread, recipient, draft, startedAt, submitId)
    return destination
  }

  return {
    target,
    roster,
    resolved,
    loading,
    selectTarget,
    submit,
    messages: streaming.length
      ? [
          ...messages.filter(({ id }) => !streaming.some((message) => message.id === id)),
          ...streaming
        ]
      : messages,
    abort: () =>
      daemon && threadId && useThreadMessagesStore.getState().abortThread(daemon, threadId),
    openMain: () =>
      api?.openInMainWindow({
        projectId: target?.projectId,
        threadId,
        directAgentId: target?.kind === 'agent' ? target.agentId : undefined
      })
  }
}
