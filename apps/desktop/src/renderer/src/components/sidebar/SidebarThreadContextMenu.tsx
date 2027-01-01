import type { Thread } from '@cowoo/shared'
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Pencil,
  Pin,
  PinOff,
  Plug,
  Trash2
} from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { TelegramThreadMenuItem } from '@/components/thread/TelegramThreadMenuItem'
import { cn } from '@/lib/class-names'

const menuItem =
  'flex select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

export function SidebarThreadContextMenu({
  thread,
  isArchived,
  isBusy,
  busy,
  onRename,
  onTogglePin,
  onArchive,
  onUnarchive,
  onSyncToChannel,
  isConnectorBound,
  onDelete
}: {
  readonly thread: Thread
  readonly isArchived: boolean
  readonly isBusy: boolean
  readonly busy: boolean
  readonly onRename: () => void
  readonly onTogglePin: () => void
  readonly onArchive: () => void
  readonly onUnarchive: () => void
  readonly isConnectorBound: boolean
  readonly onSyncToChannel?: () => void
  readonly onDelete: () => void
}) {
  const { t } = useTranslation()
  const PinIcon = thread.pinned ? PinOff : Pin

  return (
    <ContextMenu.Portal>
      <ContextMenu.Content
        collisionPadding={8}
        className="z-50 min-w-40 max-w-64 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
      >
        {isArchived ? (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onUnarchive}>
            <ArchiveRestore className="size-3.5" />
            {t('sidebar.unarchiveThread', 'Unarchive')}
          </ContextMenu.Item>
        ) : (
          <>
            <ContextMenu.Item className={menuItem} onSelect={onRename}>
              <Pencil className="size-3.5" />
              {t('sidebar.renameThread')}
            </ContextMenu.Item>
            <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onTogglePin}>
              <PinIcon className="size-3.5" />
              {t(thread.pinned ? 'sidebar.unpinThread' : 'sidebar.pinThread')}
            </ContextMenu.Item>
            {onSyncToChannel && (
              <ContextMenu.Item className={menuItem} onSelect={onSyncToChannel}>
                <Plug className="size-3.5" />
                {isConnectorBound
                  ? t('connectors.manageFeishuGroup', 'Feishu Group')
                  : t('connectors.createFeishuGroup', 'Create Feishu Group')}
              </ContextMenu.Item>
            )}
            <TelegramThreadMenuItem
              thread={thread}
              isFeishuBound={isConnectorBound}
              contextMenuClassName={menuItem}
            />
            <ContextMenu.Item className={menuItem} disabled={busy || isBusy} onSelect={onArchive}>
              <Archive className="size-3.5" />
              {t('sidebar.archiveThread', 'Archive')}
            </ContextMenu.Item>
            {isBusy && (
              <div
                role="note"
                className="mx-1 my-1 flex items-start gap-1.5 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-[11px] leading-snug text-amber-500"
              >
                <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                <span>
                  {t(
                    'sidebar.archiveDisabledBusy',
                    'Thread is running. Wait until it finishes to archive.'
                  )}
                </span>
              </div>
            )}
          </>
        )}
        <ContextMenu.Separator className="mx-1 my-1 h-px bg-border" />
        <ContextMenu.Item
          className={cn(
            menuItem,
            'text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive'
          )}
          disabled={busy || isBusy}
          onSelect={onDelete}
        >
          <Trash2 className="size-3.5" />
          {t('sidebar.deleteThread')}
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  )
}
