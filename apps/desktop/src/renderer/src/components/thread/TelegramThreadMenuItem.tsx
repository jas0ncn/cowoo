import type { TelegramConnectorOverview, Thread } from '@cowoo/shared'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Button } from '@/components/ui/button'
import { openConnectorExternalUrl } from '@/lib/connector-links'
import { telegramExternalUrl } from '@/lib/telegram-links'
import { resolveThreadFeishuBinding } from '@/lib/thread-connector-state'
import { useConnectorsStore } from '@/state/connectors-store'
import { useTelegramConnectorsStore } from '@/state/telegram-connectors-store'
import { connectTelegram, manageProjectTelegram } from '@/state/telegram-menu-actions'

type TelegramThreadMenuProps = { readonly thread: Thread; readonly isFeishuBound: boolean } & (
  | { readonly contextMenuClassName: string }
  | { onSelect(): void }
)

export function TelegramThreadMenuItem(props: TelegramThreadMenuProps) {
  const { thread } = props
  const { t } = useTranslation()
  const threadLink = (overview: TelegramConnectorOverview | null) =>
    overview?.threadLinks.find((link) => link.threadId === thread.id)
  const bindingId = useTelegramConnectorsStore((state) => threadLink(state.overview)?.bindingId)
  if (!bindingId && props.isFeishuBound) return null

  function activate() {
    // A binding can change between opening the menu and selecting the action.
    const link = threadLink(useTelegramConnectorsStore.getState().overview)
    if (link?.bindingId !== bindingId) return
    if (!link) {
      const { feishu } = useConnectorsStore.getState().providers
      if (resolveThreadFeishuBinding(feishu, thread).kind !== 'none') return
      void connectTelegram(thread.projectId, thread.id)
      return
    }
    const url = telegramExternalUrl(link.url)
    if (url) openConnectorExternalUrl(url)
    else manageProjectTelegram(thread.projectId)
  }
  const label = (
    <>
      <ConnectorBrandIcon brand="telegram" className="size-3.5" />
      {bindingId ? t('telegram.open', 'Open Telegram') : t('telegram.connect', 'Connect Telegram')}
    </>
  )
  if ('contextMenuClassName' in props) {
    return (
      <ContextMenu.Item className={props.contextMenuClassName} onSelect={activate}>
        {label}
      </ContextMenu.Item>
    )
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-auto w-full justify-start gap-2 py-1.5 text-left font-normal whitespace-normal text-foreground hover:text-foreground"
      onClick={() => {
        props.onSelect()
        activate()
      }}
    >
      {label}
    </Button>
  )
}
