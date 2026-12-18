import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ScreenSnapFocus } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { ScreenSnapChatHeader } from './ScreenSnapChatHeader'
import { ScreenSnapRecallBar } from './ScreenSnapRecallBar'
import { ScreenSnapComposer } from './ScreenSnapComposer'
import { ScreenSnapChatView } from './ScreenSnapChatView'
import { ScreenSnapPermissionNotice } from './ScreenSnapPermissionNotice'
import { useScreenSnapState } from './use-screen-snap-state'
import { useScreenSnapThread } from './use-screen-snap-thread'

export function ScreenSnapPanelApp() {
  const { t } = useTranslation()
  const api = window.cowooDesktop?.screenSnap
  const state = useScreenSnapState()
  const session = useScreenSnapThread(state)
  const [draft, setDraft] = useState('')
  const active = Boolean(state && state.mode !== 'idle')
  const draftPresent = Boolean(draft.trim())
  useLayoutEffect(() => {
    if (active) void api?.setDraftPresent(draftPresent).catch(() => {})
  }, [api, active, draftPresent])
  const [popover, setPopover] = useState<'targets' | 'preview' | null>(null)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState(false)
  const submission = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const shell = useRef<HTMLElement>(null)
  const chatting = state?.mode === 'chatting'
  const reply = state?.recentSessions.find(
    ({ threadId }) => threadId === session.resolved?.thread?.id
  )
  const locked = state?.mode === 'locked'

  useEffect(() => {
    if (!active) {
      submission.current?.abort()
      submission.current = null
      setSending(false)
      setDraft('')
      setSendError(false)
    } else {
      overPanel.current = true
    }
    setPopover(null)
  }, [state?.mode])

  useLayoutEffect(() => {
    if (!active || popover) return
    input.current?.focus()
    // A reused panel can mount the field before AppKit makes the window key.
    const restoreInput = () => {
      if (document.activeElement === document.body) input.current?.focus({ preventScroll: true })
    }
    window.addEventListener('focus', restoreInput)
    return () => window.removeEventListener('focus', restoreInput)
  }, [active, state?.mode, popover])

  useEffect(() => {
    if (!api || !active || !shell.current) return
    const element = shell.current
    const fit = () => {
      if (chatting) return
      const actual =
        element.scrollHeight + 40 + (popover === 'targets' ? 264 : popover === 'preview' ? 224 : 0)
      void api.fitContent(Math.min(1200, Math.ceil(actual)))
    }
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    fit()
    return () => observer.disconnect()
  }, [active, api, chatting, popover])

  const overPanel = useRef(true)
  if (!state || !api || !active) return null
  const stage = state.stage
  const name = session.resolved?.agent.name
  const canSend = Boolean(
    (draft.trim() || stage) &&
    name &&
    !session.loading &&
    !sending &&
    !state.busy &&
    !state.submitting &&
    state.mode !== 'repicking' &&
    !state.marqueeState
  )
  const error = sendError ? 'sendFailed' : state.issue

  async function submit() {
    if (!api || !canSend || submission.current) return
    const pending = new AbortController()
    const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(25_000)])
    submission.current = pending
    setSending(true)
    setSendError(false)
    setPopover(null)
    let id: number | null = null
    let target: ScreenSnapFocus | undefined
    try {
      id = await api.beginSubmit()
      if (id === null || pending.signal.aborted) return
      target = await session.submit(draft, stage, id, signal)
      if (submission.current !== pending) return
      if (target) setDraft('')
      else setSendError(true)
    } catch {
      if (submission.current === pending) setSendError(true)
    } finally {
      if (id !== null) void api.finishSubmit(id, Boolean(target), target).catch(() => {})
      if (submission.current === pending) {
        submission.current = null
        setSending(false)
      }
    }
  }

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (canDismissOnEscape(event)) {
      event.preventDefault()
      if (popover) setPopover(null)
      else void api?.cancel()
      return
    }
    if (event.key === 'Enter' && state?.marqueeState?.phase === 'adjusting') {
      event.preventDefault()
      void api?.confirmMarquee()
      return
    }
    const inInput = event.target === input.current
    if (inInput && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void submit()
    } else if (
      !chatting &&
      !state?.marqueeState &&
      (locked || !inInput || !draft) &&
      ['ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault()
      void api?.stepDepth(event.key === 'ArrowUp' ? -1 : 1)
    } else if (!inInput && !event.metaKey && !event.ctrlKey && !event.altKey && !sending) {
      const key = event.key.toLowerCase()
      if (key === 'r' && locked) void api?.pick()
      if (key === 's' && !locked && !chatting) void api?.startMarquee()
    }
  }

  return (
    <div
      className={cn('min-h-dvh p-5', chatting && 'h-dvh')}
      onKeyDown={keyboard}
      onPointerMove={(event) => {
        const overContent =
          event.target instanceof Element && Boolean(event.target.closest('.screen-snap-panel'))
        if (overContent !== overPanel.current) {
          overPanel.current = overContent
          void api.panelHover(overContent)
        }
      }}
    >
      <section
        ref={shell}
        aria-label={t('screenSnap.title')}
        className={cn(
          'screen-snap-panel flex min-w-0 flex-col border border-border bg-card text-foreground shadow-floating',
          chatting ? 'h-full rounded-2xl' : locked ? 'rounded-2xl' : 'rounded-[24px]'
        )}
      >
        {chatting && (
          <ScreenSnapChatHeader
            session={session}
            reply={reply}
            open={popover === 'targets'}
            onOpen={(open) => {
              if (!sending) setPopover(open ? 'targets' : null)
            }}
            sending={sending}
          />
        )}
        {chatting && session.target && (
          <ScreenSnapChatView
            key={session.resolved?.thread?.id ?? session.target.agentId}
            messages={session.messages}
            agents={session.resolved?.teammates ?? []}
            projectId={session.target.projectId}
          />
        )}
        {!session.loading && !name ? (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
            <p>{t('screenSnap.noAgents')}</p>
            <Button size="sm" onClick={() => void session.openMain()}>
              {t('screenSnap.openCowoo')}
            </Button>
          </div>
        ) : (
          <ScreenSnapComposer
            state={state}
            session={session}
            sending={sending}
            canSend={canSend}
            error={error}
            popover={popover}
            setPopover={setPopover}
            draft={draft}
            setDraft={setDraft}
            input={input}
            submit={submit}
          />
        )}
        {!chatting && !locked && <ScreenSnapPermissionNotice permissions={state.permissions} />}
        {state.mode === 'picking' && !state.marqueeState && (
          <ScreenSnapRecallBar session={state.recentSessions[0]} />
        )}
      </section>
    </div>
  )
}
