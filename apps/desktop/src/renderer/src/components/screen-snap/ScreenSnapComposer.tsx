import type { RefObject } from 'react'
import type { ScreenSnapSessionState } from '@cowoo/shared'
import { ArrowUp, Crosshair, Frame, RotateCcw, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { ScreenSnapAgentPicker } from './ScreenSnapAgentPicker'
import { ScreenSnapCaptureChip } from './ScreenSnapCaptureChip'
import type { useScreenSnapThread } from './use-screen-snap-thread'

type Popover = 'targets' | 'preview' | null

export function ScreenSnapComposer({
  state,
  session,
  sending,
  canSend,
  error,
  popover,
  setPopover,
  draft,
  setDraft,
  input,
  submit
}: {
  state: ScreenSnapSessionState
  session: ReturnType<typeof useScreenSnapThread>
  sending: boolean
  canSend: boolean
  error: string | null
  popover: Popover
  setPopover(value: Popover): void
  draft: string
  setDraft(value: string): void
  input: RefObject<HTMLTextAreaElement | null>
  submit(): Promise<void>
}) {
  const { t } = useTranslation()
  const api = window.cowooDesktop?.screenSnap
  const { stage, mode } = state
  const chatting = mode === 'chatting'
  const locked = mode === 'locked'
  const running = session.messages.some((message) => message.status === 'streaming')
  function placeholder() {
    if (chatting) return t('screenSnap.followUp')
    if (state.pointerOverSelf) return t('screenSnap.selfPlaceholder')
    if (session.target?.kind === 'thread')
      return t('screenSnap.askThread', { defaultValue: t('screenSnap.question') })
    const agent = session.resolved?.agent
    return agent ? t('screenSnap.askAgent', { name: agent.name }) : t('screenSnap.question')
  }
  return (
    <div className={cn('space-y-1.5 px-3 pb-2', chatting ? 'border-t border-border pt-2' : 'pt-1')}>
      {stage && (
        <ScreenSnapCaptureChip
          key={stage.id}
          stage={stage}
          preview={popover === 'preview'}
          setPreview={(preview) => {
            if (!sending) setPopover(preview ? 'preview' : null)
          }}
          onClear={() => {
            if (!sending) void api?.clearCapture()
          }}
        />
      )}
      {error && (
        <p className="text-xs text-status-attention" role="status">
          {t(`screenSnap.${error}`)}
        </p>
      )}
      <div className="flex min-h-9 items-center gap-1">
        {!chatting && (
          <ScreenSnapAgentPicker
            session={session}
            open={popover === 'targets'}
            onOpen={(open) => {
              if (!sending) setPopover(open ? 'targets' : null)
            }}
          />
        )}
        {!locked && (
          <div className="flex shrink-0 gap-0.5">
            {(chatting || state.marqueeState || !state.overlayBounds) && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('screenSnap.snap')}
                title={t('screenSnap.snap')}
                disabled={sending || state.busy}
                onClick={() => void api?.pick()}
              >
                <Crosshair />
              </Button>
            )}
            <Button
              size="icon-sm"
              variant={state.marqueeState ? 'secondary' : 'ghost'}
              aria-label={t('screenSnap.marquee')}
              title={t('screenSnap.marquee')}
              disabled={sending || state.busy || !!state.marqueeState}
              onClick={() => void api?.startMarquee()}
            >
              <Frame />
            </Button>
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={draft}
          readOnly={sending}
          aria-label={t('screenSnap.question')}
          placeholder={placeholder()}
          onChange={(event) => setDraft(event.target.value)}
          className={cn(
            'min-w-0 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground',
            chatting
              ? 'field-sizing-content max-h-[calc(4lh+8px)] overflow-y-auto border-y-4 border-transparent'
              : 'py-1'
          )}
        />
        {locked && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('screenSnap.repick')}
            title={t('screenSnap.repick')}
            disabled={sending}
            onClick={() => void api?.pick()}
          >
            <RotateCcw />
          </Button>
        )}
        {chatting && running && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('screenSnap.stop')}
            onClick={() => void session.abort()}
          >
            <Square />
          </Button>
        )}
        <Button
          size="icon-sm"
          aria-label={t('screenSnap.send')}
          title={t('screenSnap.send')}
          disabled={!canSend}
          onClick={() => void submit()}
        >
          <ArrowUp />
        </Button>
        {!chatting && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('screenSnap.close')}
            onClick={() => void api?.close()}
          >
            <X />
          </Button>
        )}
      </div>
    </div>
  )
}
