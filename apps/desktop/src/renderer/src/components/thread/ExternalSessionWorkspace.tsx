import { sessionSourceToGroup } from '@cowoo/shared'
import { ArrowDown, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ExternalSessionFooter, ExternalSessionHeader } from './ExternalSessionChrome'
import { ExternalSessionMessageItem } from './ExternalSessionMessageItem'
import { sessionGroupLabel } from './SessionSourceIcon'

export const externalSessionAtBottomRef = { current: true }

export function ExternalSessionWorkspace() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const active = useExternalSessionsStore((s) => s.activeExternalSession)
  const transcript = useExternalSessionsStore((s) => s.transcript)
  const loading = useExternalSessionsStore((s) => s.transcriptLoading)
  const loadingOlder = useExternalSessionsStore((s) => s.loadingOlder)
  const error = useExternalSessionsStore((s) => s.transcriptError)
  const hasUnseenUpdate = useExternalSessionsStore((s) => s.hasUnseenUpdate)
  const refreshActive = useExternalSessionsStore((s) => s.refreshActiveTranscript)
  const loadOlder = useExternalSessionsStore((s) => s.loadOlderTurns)
  const markSeen = useExternalSessionsStore((s) => s.markUpdateSeen)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [showJumpButton, setShowJumpButton] = useState(false)

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current
    if (!el) return
    externalSessionAtBottomRef.current = true
    setShowJumpButton((prev) => (prev ? false : prev))
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 1) {
      el.scrollTo({ top: el.scrollHeight, behavior })
    }
  }, [])

  useEffect(() => {
    if (transcript && externalSessionAtBottomRef.current) {
      scrollToBottom('auto')
    }
  }, [transcript?.revision, transcript?.turns.length, scrollToBottom])

  useEffect(() => {
    if (!daemon || !active) return
    const onFocus = () => void refreshActive(daemon, true)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [daemon, active, refreshActive])

  if (!active) return null

  const sourceLabel = sessionGroupLabel(sessionSourceToGroup(active.source))
  const displayTitle = transcript?.summary.title || active.title

  return (
    <main className="@container flex min-w-0 flex-1 flex-col">
      <ExternalSessionHeader
        source={active.source}
        title={displayTitle}
        cwd={transcript?.summary.cwd ?? null}
        loading={loading}
        disabled={!daemon || loading}
        onSync={() => daemon && void refreshActive(daemon, false)}
      />

      <div className="workspace-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={(event) => {
              const el = event.currentTarget
              const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
              externalSessionAtBottomRef.current = nearBottom
              const nextShow = !nearBottom && Boolean(transcript?.turns.length)
              setShowJumpButton((prev) => (prev === nextShow ? prev : nextShow))
              if (nearBottom && hasUnseenUpdate) markSeen()
            }}
            className="flex-1 overflow-y-auto py-5"
          >
            <div className="thread-content-column">
              {transcript?.hasMoreOlder && daemon && (
                <div className="mb-3 flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={loadingOlder}
                    onClick={() => void loadOlder(daemon)}
                  >
                    {loadingOlder
                      ? t('common.loading', 'Loading…')
                      : t('externalSessions.loadOlder', 'Load earlier turns')}
                  </Button>
                </div>
              )}

              {loading && !transcript && (
                <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t('workspace.loadingMessages', 'Loading conversation...')}</span>
                </div>
              )}

              {error && !transcript && (
                <div className="rounded-xl border border-border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">
                    {t('externalSessions.unavailableTitle', 'Source session unavailable')}
                  </p>
                  <p className="mt-1 text-xs">
                    {t(
                      'externalSessions.unavailableBody',
                      'This {{source}} session could not be read from disk. It may have been removed or archived by the source tool.',
                      { source: sourceLabel }
                    )}
                  </p>
                </div>
              )}

              {transcript?.turns.map((turn) => (
                <ExternalSessionMessageItem key={turn.index} source={active.source} turn={turn} />
              ))}
            </div>
          </div>

          {hasUnseenUpdate ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  if (daemon) void refreshActive(daemon, true).then(() => scrollToBottom('smooth'))
                  else scrollToBottom('smooth')
                  markSeen()
                }}
                className="pointer-events-auto rounded-full border border-brand-text/20 bg-brand-soft text-brand-text shadow-md hover:bg-brand-soft/80"
              >
                <ArrowDown className="size-3" />
                {t('externalSessions.newMessages', 'New messages in source session')}
              </Button>
            </div>
          ) : (
            showJumpButton && (
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                onClick={() => scrollToBottom('smooth')}
                aria-label={t('workspace.jumpToBottom', 'Jump to bottom')}
                className="absolute right-8 bottom-3 z-20 size-8 rounded-full border border-border bg-card shadow-md"
              >
                <ArrowDown className="size-4" />
              </Button>
            )
          )}
        </div>

        <ExternalSessionFooter
          source={active.source}
          sessionId={active.sessionId}
          title={displayTitle}
        />
      </div>
    </main>
  )
}
