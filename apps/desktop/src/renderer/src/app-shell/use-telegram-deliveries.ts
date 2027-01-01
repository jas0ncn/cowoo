import { useEffect } from 'react'
import {
  refreshTelegramDeliveries,
  useTelegramConnectorsStore
} from '@/state/telegram-connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useTelegramDeliveries(): void {
  const daemon = useWorkspaceStore((state) => state.daemon)
  const threadId = useWorkspaceStore((state) => state.activeThreadId)
  const available = useTelegramConnectorsStore((state) => state.live && Boolean(state.overview))
  useEffect(() => {
    if (available && daemon && threadId) void refreshTelegramDeliveries(daemon, threadId)
  }, [available, daemon, threadId])
}
