import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useExternalSessionsStore } from './external-sessions-store'
import {
  BASELINE_KEY,
  compareReadCursor,
  computeMinReadWatermark,
  parseReadCursor,
  readCursor,
  ZERO_READ_CURSOR,
  type ReadCursor,
  type StoredReadValue
} from './thread-read-cursor'
import { useUiShellStore } from './ui-shell-store'
import { useWorkspaceStore } from './workspace-store'

export * from './thread-read-cursor'

export const useReadThrough = create<Record<string, StoredReadValue>>()(
  persist(() => ({}), { name: 'cowoo.threadReadThrough' })
)

// Seed a one-time baseline so historical threads completed before this feature do not all appear unread.
if (!useReadThrough.getState()[BASELINE_KEY]) {
  useReadThrough.setState({ [BASELINE_KEY]: Date.now() })
}

export function getMinReadWatermark(
  state: Record<string, StoredReadValue> = useReadThrough.getState()
): number {
  return computeMinReadWatermark(state)
}

export function markThreadReadUpTo(
  threadId: string,
  at: number,
  messageId: string | null = null
): void {
  if (!threadId || !Number.isFinite(at) || at <= 0) return
  const next: ReadCursor = {
    at,
    id: messageId && messageId.length > 0 ? messageId : null
  }
  const prev = readCursor(useReadThrough.getState(), threadId)
  if (compareReadCursor(next, prev) > 0) {
    useReadThrough.setState({ [threadId]: next.id === null ? next.at : next })
  }
}

export function useThreadReadCursor(threadId: string | null): ReadCursor {
  const raw = useReadThrough((state) =>
    threadId ? (state[threadId] ?? state[BASELINE_KEY]) : undefined
  )
  return threadId ? (parseReadCursor(raw) ?? ZERO_READ_CURSOR) : ZERO_READ_CURSOR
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

interface ActiveBottomState {
  readonly threadId: string
  readonly atBottom: boolean
  readonly settled: boolean
}

let activeBottomState: ActiveBottomState | null = null

export function setActiveThreadBottomState(
  threadId: string | null,
  atBottom: boolean,
  settled: boolean
): void {
  activeBottomState = threadId ? { threadId, atBottom, settled } : null
}

export function isThreadSettledAtBottom(threadId: string): boolean {
  return (
    activeBottomState !== null &&
    activeBottomState.threadId === threadId &&
    activeBottomState.settled &&
    activeBottomState.atBottom
  )
}
