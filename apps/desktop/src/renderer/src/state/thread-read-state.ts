import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useDirectThreadStatusStore } from './direct-thread-status-store'
import { useExternalSessionsStore } from './external-sessions-store'
import { useUiShellStore } from './ui-shell-store'
import { useWorkspaceStore } from './workspace-store'

export const BASELINE_KEY = '__baseline__'

export const useReadThrough = create<Record<string, number>>()(
  persist(() => ({}), { name: 'cowoo.threadReadThrough' })
)
// Seed a one-time baseline so historical threads completed before this feature do not all appear unread.
if (!useReadThrough.getState()[BASELINE_KEY]) {
  useReadThrough.setState({ [BASELINE_KEY]: Date.now() })
}
const useLiveCompletion = create<Record<string, number>>(() => ({}))

export function readWatermark(state: Record<string, number>, threadId: string): number {
  return state[threadId] ?? state[BASELINE_KEY] ?? 0
}

export function getMinReadWatermark(
  state: Record<string, number> = useReadThrough.getState()
): number {
  const baseline = state[BASELINE_KEY] ?? 0
  let min = baseline > 0 ? baseline : Number.POSITIVE_INFINITY
  for (const [key, value] of Object.entries(state)) {
    if (key === BASELINE_KEY || typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      continue
    if (value < min) min = value
  }
  return Number.isFinite(min) ? Math.floor(min) : 0
}

export function markThreadReadUpTo(threadId: string, at: number): void {
  if (!threadId || !Number.isFinite(at) || at <= 0) return
  if (at > readWatermark(useReadThrough.getState(), threadId)) {
    useReadThrough.setState({ [threadId]: at })
  }
}

export function useThreadReadWatermark(threadId: string | null): number {
  return useReadThrough((s) => (threadId ? readWatermark(s, threadId) : 0))
}

export function isThreadActivelyViewedAndFocused(threadId: string): boolean {
  if (!threadId) return false
  if (useWorkspaceStore.getState().activeThreadId !== threadId) return false
  const shell = useUiShellStore.getState()
  if (shell.workspaceView !== 'chat' || shell.settingsOpen) return false
  if (useExternalSessionsStore.getState().activeExternalSession !== null) return false
  return (
    typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
  )
}

export function recordThreadCompletion(threadId: string, at: number) {
  if (at > (useLiveCompletion.getState()[threadId] ?? 0))
    useLiveCompletion.setState({ [threadId]: at })
}

export function getLiveThreadCompletion(threadId: string): number {
  return useLiveCompletion.getState()[threadId] ?? 0
}

export function useUnreadCompletion(threadId: string, savedCompletion = 0) {
  const latest = useLiveCompletion((s) => Math.max(savedCompletion, s[threadId] ?? 0))
  return useReadThrough((s) => latest > readWatermark(s, threadId))
}

export function useMarkVisibleThreadRead(projectId: string | null, threadId: string | null) {
  const isChatView = useUiShellStore((s) => s.workspaceView === 'chat')
  const settingsOpen = useUiShellStore((s) => s.settingsOpen)
  const hasExternal = useExternalSessionsStore((s) => s.activeExternalSession !== null)
  const saved = useWorkspaceStore((s) =>
    projectId && threadId
      ? (s.threadsByProject[projectId]?.find((t) => t.id === threadId)?.lastCompletedAt ?? 0)
      : 0
  )
  const live = useLiveCompletion((s) => (threadId ? (s[threadId] ?? 0) : 0))
  const directLatest = useDirectThreadStatusStore((s) => {
    if (!threadId) return 0
    const key = s.keyByThreadId[threadId]
    return key ? (s.byKey[key]?.recentCompletions[0]?.completedAt ?? 0) : 0
  })
  const latest = Math.max(saved, live, directLatest)

  useEffect(() => {
    if (!threadId || !latest || !isChatView || settingsOpen || hasExternal) return
    const mark = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        markThreadReadUpTo(threadId, latest)
      }
    }
    mark()
    window.addEventListener('focus', mark)
    document.addEventListener('visibilitychange', mark)
    return () => {
      window.removeEventListener('focus', mark)
      document.removeEventListener('visibilitychange', mark)
    }
  }, [threadId, latest, isChatView, settingsOpen, hasExternal])
}
