import { CHIEF_THREAD_ID, type ChiefSettings } from '@cowoo/shared'
import { BookOpen, PanelLeft, PanelRight, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InteractionBannerDock } from '@/components/thread/InteractionBannerDock'
import { MessageTimeline } from '@/components/thread/MessageTimeline'
import { Button } from '@/components/ui/button'
import { runtimeResource } from './onboarding/woo-preference-client'
import { ensureThreadHistory } from '@/state/thread-history-cache'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { enabledEngines, wooReady } from './onboarding/woo-models'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { WooWelcome } from './WooWelcome'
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
  const [rightOpen, setRightOpen] = useState(false)
  const empty = useThreadMessagesStore((s) => s.messagesByThread[CHIEF_THREAD_ID]?.length === 0)
  const [runtime, setRuntime] = useState<ChiefSettings>()
  const welcomeOpen = useUiShellStore((s) => s.welcomeOpen)
  const configured = useEngineSettingsStore(
    (s) =>
      runtime && wooReady(runtime, enabledEngines(s.engines, s.engineSettings), s.modelCatalogs)
  )
  const [historyFailed, setHistoryFailed] = useState(false)
  const welcome = empty && !historyFailed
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
    if (!daemon || settingsOpen || welcomeOpen) return
    const controller = new AbortController()
    void runtimeResource
      .load(daemon, controller.signal)
      .then(setRuntime)
      .catch(() => {
        if (!controller.signal.aborted) setRuntime(undefined)
      })
    return () => controller.abort()
  }, [daemon, settingsOpen, welcomeOpen])

  return (
    <>
      <main className="woo-space @container flex min-w-0 flex-1 flex-col bg-background">
        <header className="titlebar-drag flex shrink-0 items-center justify-between gap-2 px-4">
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
            <ChiefAvatar className="titlebar-no-drag size-6" />
            <span className="truncate text-[13px] font-medium">{t('chief.name', 'Woo')}</span>
          </div>
          <div className="titlebar-no-drag flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-controls="chief-files-sidebar"
              aria-expanded={rightOpen}
              aria-label={t('chief.memory', 'Identity and memory')}
              onClick={() => setRightOpen(!rightOpen)}
            >
              {rightOpen ? <PanelRight /> : <BookOpen />}
              <span className="hidden @sm:inline">{t('chief.memory', 'Identity and memory')}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('chief.settingsTitle', 'Woo')}
              title={t('chief.settingsTitle', 'Woo')}
              onClick={() => openSettings('chief')}
            >
              <Settings2 />
            </Button>
          </div>
        </header>
        <div className={welcome ? 'flex min-h-0 flex-1 flex-col overflow-y-auto py-6' : 'contents'}>
          {welcome ? (
            <div className="mt-auto shrink-0">
              <WooWelcome />
            </div>
          ) : historyFailed ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2">
              <p role="alert" className="text-sm text-destructive">
                {t('chief.historyError', 'Could not load your conversation with Woo.')}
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
                'Could not send the message. Check Woo settings and try again.'
              )}
            </p>
          )}
          <ChiefComposer welcome={welcome} configured={configured} unavailable={historyFailed} />
          {welcome && <div className="mb-auto h-10 shrink-0" />}
        </div>
      </main>
      {rightOpen && (
        <aside
          id="chief-files-sidebar"
          className="flex w-64 shrink-0 flex-col border-l border-border bg-background"
        >
          <header className="titlebar-drag flex shrink-0 items-center justify-between border-b border-border px-3">
            <span className="text-sm font-medium">{t('chief.memory', 'Identity and memory')}</span>
            <Button
              className="titlebar-no-drag"
              variant="ghost"
              size="icon-sm"
              aria-label={t('sidebar.collapseRight', 'Collapse Right Sidebar')}
              onClick={() => setRightOpen(false)}
            >
              <PanelRight />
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
