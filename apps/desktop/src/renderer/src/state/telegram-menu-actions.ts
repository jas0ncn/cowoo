import { telegramBindLinks, type TelegramBindRequest } from '../../../shared/telegram-bind'
import { openConnectorExternalUrl } from '@/lib/connector-links'
import { useTelegramConnectorsStore } from './telegram-connectors-store'
import { useUiShellStore } from './ui-shell-store'

export function manageProjectTelegram(projectId: string): void {
  useUiShellStore.getState().openTelegramSettings({ kind: 'project', projectId })
}

export async function connectTelegram(projectId: string, threadId?: string): Promise<void> {
  const { overview, live } = useTelegramConnectorsStore.getState()
  if (!live || !overview?.owner) return manageProjectTelegram(projectId)
  const bot = overview.bots.find(
    (entry) => entry.role === 'woo' && entry.enabled && entry.status === 'connected'
  )
  if (!bot) return manageProjectTelegram(projectId)

  const request: TelegramBindRequest = {
    kind: threadId === undefined ? 'project' : 'thread',
    id: threadId ?? projectId,
    bot: bot.username
  }
  const links = telegramBindLinks(request)
  if (!links) return manageProjectTelegram(projectId)
  const openNative = window.cowooDesktop?.tryOpenTelegramBind
  if (openNative && (await openNative(request).catch(() => false))) return
  openConnectorExternalUrl(links.https)
}
