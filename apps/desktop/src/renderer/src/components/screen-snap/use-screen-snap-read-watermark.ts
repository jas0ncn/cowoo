import { useEffect } from 'react'
import type { Message } from '@cowoo/shared'
import { markThreadReadUpTo } from '@/state/thread-read-state'

export function useScreenSnapReadWatermark(
  threadId: string | undefined,
  messages: readonly Message[]
) {
  const api = window.cowooDesktop?.screenSnap
  useEffect(() => {
    if (!api || !threadId) return
    const advance = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return
      const scroller = document.querySelector('[data-snap-timeline]')
      if (!scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 24)
        return
      const completed = messages.findLast(
        (message) =>
          message.senderType === 'agent' &&
          (message.status === 'done' || message.status === 'error') &&
          message.completedAt
      )
      if (!completed?.completedAt) return
      const { completedAt, id } = completed
      void api
        .markThreadRead({ threadId, at: completedAt, messageId: id })
        .then((relayed) => {
          if (!relayed && document.hasFocus()) markThreadReadUpTo(threadId, completedAt, id)
        })
        .catch(() => {})
    }
    const frame = requestAnimationFrame(advance)
    window.addEventListener('focus', advance)
    window.addEventListener('scroll', advance, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('focus', advance)
      window.removeEventListener('scroll', advance, true)
    }
  }, [api, messages, threadId])
}
