import { WooSidebar, wooPanels, type WooPanel } from './WooSidebar'
import { usePlans } from './planner/plan-client'
import { WOO_THREAD_ID, type WooSettings } from '@cowoo/shared'
import { PanelLeft, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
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
import { floatWooBubble } from './float-woo-bubble'
import { WooComposer } from './WooComposer'
import { MemoryReceipt } from '../memory/MemoryReceipt'
import { WorkspaceDropOverlay } from '@/components/thread/WorkspaceDropOverlay'
import { useWooFileDrop } from './use-woo-file-drop'

export function WooWorkspace() {
  const { t } = useTranslation()
  const conversation = useRef<HTMLDivElement>(null)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const settingsOpen = useUiShellStore((s) => s.settingsOpen)
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiShellStore((s) => s.setSidebarOpen)
  const [panel, setPanel] = useState<WooPanel>(null)
  const [focus, focusMemory] = useState<{ id: string }>()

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
  const { fileDragOver, dropHandlers } = useWooFileDrop(!historyFailed)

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
      <main className="@container flex min-w-0 flex-1 flex-col">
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
          <div className="titlebar-no-drag flex min-w-0 items-center gap-1">
            {!panel &&
              wooPanels.map(([value, Icon, label, iconColor]) => (
                <Button
                  key={value}
                  variant="ghost"
                  size="sm"
                  className="min-w-7 shrink gap-1 px-1.5 @sm:px-2"
                  aria-label={t(label)}
                  title={t(label)}
                  aria-controls="woo-sidebar"
                  onClick={() => {
                    focusMemory(undefined)
                    setPanel(value)
                  }}
                >
                  <Icon className={iconColor} />
                  <span className="hidden max-w-28 truncate @sm:inline">{t(label)}</span>
                  {value === 'plans' &&
                    (unread > 0 ? (
                      <span className="size-1.5 rounded-full bg-amber-400" />
                    ) : (
                      count > 0 && (
                        <span className="hidden rounded-full bg-muted px-1.5 text-[11px] tabular-nums @sm:inline">
                          {count}
                        </span>
                      )
                    ))}
                </Button>
              ))}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('woo.name') + ' · ' + t('sidebar.settings')}
              title={t('woo.name') + ' · ' + t('sidebar.settings')}
              onClick={() => openSettings('woo')}
            >
              <Settings2 />
            </Button>
          </div>
        </header>
        <div
          ref={conversation}
          className="woo-space workspace-panel relative flex min-h-0 flex-1 flex-col overflow-hidden"
          {...dropHandlers}
        >
          <WorkspaceDropOverlay visible={fileDragOver} />
          <div
            className={welcome ? 'flex min-h-0 flex-1 flex-col overflow-y-auto py-6' : 'contents'}
          >
            {welcome ? (
              <div className="mt-auto shrink-0">{!welcomeOpen && <WooWelcome />}</div>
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
                setPanel('about')
              }}
            />
            <WooComposer
              onSent={(id) => floatWooBubble(conversation.current, id)}
              welcome={welcome}
              configured={configured}
              unavailable={historyFailed}
            />
            {welcome && <div className="mb-auto h-10 shrink-0" />}
          </div>
        </div>
      </main>
      <WooSidebar
        panel={panel}
        focus={focus}
        change={(next) => {
          focusMemory(undefined)
          setPanel(next)
        }}
      />
    </>
  )
}
