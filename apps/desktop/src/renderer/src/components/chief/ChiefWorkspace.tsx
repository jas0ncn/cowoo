import { CHIEF_THREAD_ID, type ChiefSettings } from '@cowoo/shared'
import { PanelLeft, PanelRight, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InteractionBannerDock } from '@/components/thread/InteractionBannerDock'
import { MessageTimeline } from '@/components/thread/MessageTimeline'
import { Button } from '@/components/ui/button'
import { daemonFetch } from '@/lib/daemon-client'
import { ensureThreadHistory } from '@/state/thread-history-cache'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useRightSidebarVisible, useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ChiefAvatar } from './ChiefAvatar'
import { ChiefComposer } from './ChiefComposer'
import { ChiefFileButtons } from './ChiefFileButton'
import { ChiefPrivateInquiries } from './ChiefPrivateInquiries'

export function ChiefWorkspace() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const settingsOpen = useUiShellStore((s) => s.settingsOpen)
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiShellStore((s) => s.setSidebarOpen)
  const rightOpen = useRightSidebarVisible()
  const toggleRight = useUiShellStore((s) => s.toggleRightSidebar)
  const [configured, setConfigured] = useState<boolean>()
  const [historyFailed, setHistoryFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const error = useThreadMessagesStore((s) => s.errorByThread[CHIEF_THREAD_ID])

  useEffect(() => {
    if (!daemon) return
    let active = true
    void ensureThreadHistory(daemon, CHIEF_THREAD_ID).then((loaded) => {
      if (active) setHistoryFailed(!loaded)
    })
    void useThreadInteractionsStore.getState().loadInteractions(daemon, CHIEF_THREAD_ID)
    return () => {
      active = false
    }
  }, [daemon, retry])

  useEffect(() => {
    if (!daemon || settingsOpen) return
    const controller = new AbortController()
    void daemonFetch<{ settings: ChiefSettings }>(daemon, '/api/settings/chief', {
      signal: controller.signal
    })
      .then(({ settings }) => setConfigured(settings.engine !== null))
      .catch(() => {
        if (!controller.signal.aborted) setConfigured(undefined)
      })
    return () => controller.abort()
  }, [daemon, settingsOpen])

  return (
    <>
      <main className="@container flex min-w-0 flex-1 flex-col bg-background">
        <header className="titlebar-drag flex shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <div className="flex min-w-0 items-center gap-2">
            {!sidebarOpen && (
              <>
                <div className="traffic-light-pad" />
                <Button
                  className="titlebar-no-drag"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('sidebar.expand', 'Expand Sidebar')}
                  onClick={() => setSidebarOpen(true)}
                >
                  <PanelLeft />
                </Button>
              </>
            )}
            <ChiefAvatar className="size-5" />
            <span className="truncate text-[13px] font-medium">{t('chief.name', 'Chief')}</span>
          </div>
          <div className="titlebar-no-drag flex items-center gap-2">
            {!rightOpen && <ChiefFileButtons compact />}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('chief.settingsTitle', 'Chief Agent')}
              title={t('chief.settingsTitle', 'Chief Agent')}
              onClick={() => openSettings('chief')}
            >
              <Settings2 />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-controls="chief-files-sidebar"
              aria-expanded={rightOpen}
              aria-label={t(rightOpen ? 'sidebar.collapseRight' : 'sidebar.expandRight')}
              onClick={toggleRight}
            >
              <PanelRight />
            </Button>
          </div>
        </header>
        {historyFailed ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2">
            <p role="alert" className="text-sm text-destructive">
              {t('chief.historyError', 'Could not load the Chief conversation.')}
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setHistoryFailed(false)
                setRetry((value) => value + 1)
              }}
            >
              {t('chief.retry', 'Retry')}
            </Button>
          </div>
        ) : (
          <MessageTimeline threadId={CHIEF_THREAD_ID} projectId={null} />
        )}
        <InteractionBannerDock threadId={CHIEF_THREAD_ID} />
        {!historyFailed && error && (
          <p role="alert" className="thread-content-column text-xs text-destructive">
            {t(
              'chief.messageError',
              'Could not send the message. Check Chief Agent settings and try again.'
            )}
          </p>
        )}
        {configured === false && (
          <div className="thread-content-column flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {t('chief.configureToChat', 'Select an engine to start chatting with Chief.')}
            </span>
            <Button size="xs" variant="outline" onClick={() => openSettings('chief')}>
              {t('agent.configure', 'Configure')}
            </Button>
          </div>
        )}
        <ChiefComposer configured={Boolean(configured) && !historyFailed} />
      </main>
      {rightOpen && (
        <aside
          id="chief-files-sidebar"
          className="flex w-56 shrink-0 flex-col border-l border-border bg-background"
        >
          <header className="titlebar-drag flex shrink-0 items-center justify-between border-b border-border px-3">
            <span className="text-sm font-medium">{t('chief.memory', 'Identity and memory')}</span>
            <Button
              className="titlebar-no-drag"
              variant="ghost"
              size="icon-sm"
              aria-label={t('chief.settingsTitle', 'Chief Agent')}
              onClick={() => openSettings('chief')}
            >
              <Settings2 />
            </Button>
          </header>
          <div className="p-3">
            <ChiefFileButtons />
          </div>
          <ChiefPrivateInquiries />
        </aside>
      )}
    </>
  )
}
