import { useEffect, useRef, useState } from 'react'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { refreshThreadHistory } from '@/state/thread-history-cache'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

const DOUBLE_ESCAPE_WINDOW_MS = 2000

export function useThreadAbort(options: {
  readonly projectId: string
  readonly threadId: string
  readonly pickerOpen: boolean
}) {
  const { projectId, threadId, pickerOpen } = options
  const isThreadRunning = useWorkspaceStore((s) =>
    Boolean(
      threadId &&
      s.threadsByProject[projectId]?.some(
        (item) => item.id === threadId && item.status === 'running'
      )
    )
  )
  const hasStreamingMessage = useThreadMessagesStore((s) =>
    Boolean(threadId && s.messagesByThread[threadId]?.some((msg) => msg.status === 'streaming'))
  )
  const isAborting = useThreadMessagesStore((s) => Boolean(s.abortingByThread[threadId]))
  const isRunning = isThreadRunning || hasStreamingMessage

  const handleAbort = useLatestCallback(() => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId || isAborting) return
    void useThreadMessagesStore
      .getState()
      .abortThread(daemon, threadId)
      .then(() => refreshThreadHistory(daemon, threadId))
  })

  const enabled = isRunning && !isAborting && !pickerOpen
  const [armed, setArmed] = useState(false)
  const armedRef = useRef(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    const clearArm = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      armedRef.current = false
      setArmed(false)
    }

    if (!enabled) {
      clearArm()
      return
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) {
        return
      }
      const shell = useUiShellStore.getState()
      if (shell.settingsOpen || shell.welcomeOpen || document.querySelector('[role="dialog"]')) {
        return
      }
      event.preventDefault()
      if (armedRef.current) {
        clearArm()
        handleAbort()
        return
      }
      armedRef.current = true
      setArmed(true)
      timerRef.current = window.setTimeout(clearArm, DOUBLE_ESCAPE_WINDOW_MS)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      clearArm()
    }
  }, [enabled, handleAbort])

  return { isRunning, isAborting, escapeAbortArmed: armed, handleAbort }
}
