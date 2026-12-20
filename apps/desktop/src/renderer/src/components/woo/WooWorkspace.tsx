import { PlanPanel } from './planner/PlanPanel'
import { usePlans } from './planner/plan-client'
import { CalendarCheck2 } from 'lucide-react'
import { WOO_THREAD_ID, type WooSettings } from '@cowoo/shared'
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
import { WooAvatar } from './WooAvatar'
import { WooComposer } from './WooComposer'
import { MemoryReceipt } from '../memory/MemoryReceipt'
import { MemoryPanel } from '../memory/MemoryPanel'

export function WooWorkspace() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const settingsOpen = useUiShellStore((s) => s.settingsOpen)
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiShellStore((s) => s.setSidebarOpen)
  const [panel, setPanel] = useState<'plans' | 'files' | null>(null)
  const [focus, focusMemory] = useState<{ id: string }>()
  const rightOpen = panel === 'files'
  const count = usePlans((s) => s.items.length)
  const unread = usePlans((s) => s.unread.length)
  const empty = useThreadMessagesStore((s) => s.messagesByThread[WOO_THREAD_ID]?.length === 0)
  const [runtime, setRuntime] = useState<WooSettings>()
  const welcomeOpen = useUiShellStore((s) => s.welcomeOpen)
  const configured = useEngineSettingsStore(
    (s) =>
      runtime && wooReady(runtime, enabledEngines(s.engines, s.engineSettings), s.modelCatalogs)
  )
  const [historyFailed, setHistoryFailed] = useState(false)
  const welcome = empty && !historyFailed
  const [retry, setRetry] = useState(0)
  const error = useThreadMessagesStore((s) => s.errorByThread[WOO_THREAD_ID])

  useEffect(() => {
    if (!daemon) return
    let active = true
    void ensureThreadHistory(daemon, WOO_THREAD_ID).then((loaded) => {
      if (active) setHistoryFailed(!loaded)
    })
    void useThreadInteractionsStore.getState().loadInteractions(daemon, WOO_THREAD_ID)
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
            <WooAvatar className="titlebar-no-drag size-6" />
            <span className="truncate text-[13px] font-medium">{t('woo.name', 'Woo')}</span>
          </div>
          <div className="titlebar-no-drag flex items-center gap-2">
            <Button
              variant={panel === 'plans' ? 'secondary' : 'ghost'}
              size="sm"
              aria-label={t('woo.followUps', 'Follow-ups')}
              aria-expanded={panel === 'plans'}
              aria-controls="woo-plans-sidebar"
              onClick={() => setPanel(panel === 'plans' ? null : 'plans')}
            >
              <CalendarCheck2 />
              <span className="hidden @sm:inline">{t('woo.followUps', 'Follow-ups')}</span>
              {unread > 0 ? (
                <span className="size-1.5 rounded-full bg-amber-400" />
              ) : (
                count > 0 && (
                  <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums">
                    {count}
                  </span>
                )
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-controls="woo-files-sidebar"
              aria-expanded={rightOpen}
              aria-label={t('woo.memory', 'Identity and memory')}
              onClick={() => {
                focusMemory(undefined)
                setPanel(rightOpen ? null : 'files')
              }}
            >
              {rightOpen ? <PanelRight /> : <BookOpen />}
              <span className="hidden @sm:inline">{t('woo.memory', 'Identity and memory')}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('woo.settingsTitle', 'Woo')}
              title={t('woo.settingsTitle', 'Woo')}
              onClick={() => openSettings('woo')}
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
                {t('woo.historyError', 'Could not load your conversation with Woo.')}
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  setHistoryFailed(false)
                  setRetry((value) => value + 1)
                }}
              >
                {t('woo.retry', 'Retry')}
              </Button>
            </div>
          ) : (
            <MessageTimeline threadId={WOO_THREAD_ID} projectId={null} />
          )}
          <InteractionBannerDock threadId={WOO_THREAD_ID} />
          {!historyFailed && error && (
            <p role="alert" className="thread-content-column text-xs text-destructive">
              {t(
                'woo.messageError',
                'Could not send the message. Check Woo settings and try again.'
              )}
            </p>
          )}
          <MemoryReceipt
            show={(id) => {
              focusMemory({ id })
              setPanel('files')
            }}
          />
          <WooComposer welcome={welcome} configured={configured} unavailable={historyFailed} />
          {welcome && <div className="mb-auto h-10 shrink-0" />}
        </div>
      </main>
      {panel && (
        <aside
          id={rightOpen ? 'woo-files-sidebar' : 'woo-plans-sidebar'}
          className="flex w-[min(320px,43vw)] shrink-0 flex-col border-l border-border bg-background max-[960px]:absolute max-[960px]:inset-y-0 max-[960px]:right-0 max-[960px]:z-20 max-[960px]:w-[min(320px,100%)] max-[960px]:shadow-xl"
        >
          <header className="titlebar-drag flex shrink-0 items-center justify-between border-b border-border px-3">
            <span className="text-sm font-medium">
              {rightOpen
                ? t('woo.memory', 'Identity and memory')
                : t('woo.followUps', 'Follow-ups')}
            </span>
            <Button
              className="titlebar-no-drag"
              variant="ghost"
              size="icon-sm"
              aria-label={t('sidebar.collapseRight', 'Collapse Right Sidebar')}
              onClick={() => setPanel(null)}
            >
              <PanelRight />
            </Button>
          </header>
          {rightOpen ? (
            <MemoryPanel key={daemon?.instanceId ?? daemon?.startedAt} focus={focus} />
          ) : (
            <PlanPanel />
          )}
        </aside>
      )}
    </>
  )
}
