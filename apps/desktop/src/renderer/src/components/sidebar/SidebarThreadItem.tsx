import type { Agent, Thread } from '@cowoo/shared'
import { Pencil, Pin, PinOff, Plug, Trash2 } from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import { memo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ThreadConnectDialog } from '@/components/thread/ThreadConnectDialog'
import { FeishuGlyph } from '@/components/settings/connectors/FeishuGlyph'
import { cn } from '@/lib/class-names'
import { useConnectorsStore } from '@/state/connectors-store'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { beginSessionPointerDrag } from '@/state/session-drag-data'
import { useWorkspaceStore } from '@/state/workspace-store'

import { SidebarThreadActionDialog } from './SidebarThreadActionDialog'
import { SidebarThreadDetails } from './SidebarThreadDetails'
import { useThreadRowStatus } from './use-thread-row-status'

const menuItem =
  'flex select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

export const SidebarThreadItem = memo(function SidebarThreadItem({
  thread,
  agentsById,
  active
}: {
  thread: Thread
  agentsById: ReadonlyMap<string, Agent>
  active: boolean
}) {
  const { t } = useTranslation()
  const [action, setAction] = useState<'rename' | 'delete' | null>(null)
  const [connectOpen, setConnectOpen] = useState(false)
  const [title, setTitle] = useState(thread.title)
  const [request, setRequest] = useState({ busy: false, error: '' })
  const { busy, error } = request
  const trigger = useRef<HTMLButtonElement>(null)
  const draggingRef = useRef(false)
  const store = useWorkspaceStore.getState
  const { RowIcon, running, highlight, iconLabel } = useThreadRowStatus(thread)
  const PinIcon = thread.pinned ? PinOff : Pin
  const bindingStatus = useConnectorsStore(
    (s) =>
      s.providers.feishu?.bindings.find((b) => b.scope === 'thread' && b.threadId === thread.id)
        ?.status ?? null
  )

  async function apply(operation: 'pin' | 'rename' | 'delete') {
    setRequest({ busy: true, error: '' })
    try {
      if (operation === 'delete') await store().deleteThread(thread)
      else
        await store().updateThread(
          thread.id,
          operation === 'pin' ? { pinned: !thread.pinned } : { title: title.trim() }
        )
      setRequest({ busy: false, error: '' })
      setAction(null)
    } catch (e) {
      setRequest({ busy: false, error: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <li>
      <ContextMenu.Root
        onOpenChange={(open) => {
          if (open) setRequest((prev) => (prev.error ? { ...prev, error: '' } : prev))
        }}
      >
        <ContextMenu.Trigger asChild>
          <button
            ref={trigger}
            type="button"
            onPointerDown={(event) => {
              beginSessionPointerDrag(
                event,
                { source: 'cowoo', sessionId: thread.id, title: thread.title },
                (dragging) => {
                  draggingRef.current = dragging
                }
              )
            }}
            onClick={() => {
              if (draggingRef.current) return
              useExternalSessionsStore.getState().closeExternalSession(store().daemon)
              store().selectThread(thread.projectId, thread.id)
            }}
            className={cn(
              'flex min-h-8 w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition',
              active
                ? 'bg-brand-soft font-semibold text-brand-text'
                : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground'
            )}
          >
            <RowIcon
              strokeWidth={2.5}
              aria-hidden="true"
              className={cn(
                'h-[1lh] w-3.5 shrink-0',
                running && 'motion-safe:animate-spin',
                highlight ? 'text-brand-text' : 'opacity-50',
                !active && !running && !highlight && !thread.pinned && 'text-muted-foreground'
              )}
            />
            {iconLabel && <span className="sr-only">{iconLabel}</span>}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{thread.title}</span>
                {bindingStatus && (
                  <FeishuGlyph
                    className={cn(
                      'size-3 shrink-0',
                      bindingStatus === 'active'
                        ? 'text-status-ready opacity-80'
                        : 'text-status-attention opacity-80'
                    )}
                  />
                )}
              </span>
              <SidebarThreadDetails
                threadId={thread.id}
                localWorkspaceSubpath={thread.localWorkspaceSubpath}
                agentsById={agentsById}
              />
            </span>
          </button>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            collisionPadding={8}
            className="z-50 min-w-32 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
          >
            <ContextMenu.Item
              className={menuItem}
              onSelect={() => {
                setTitle(thread.title)
                setAction('rename')
              }}
            >
              <Pencil className="size-3.5" />
              {t('sidebar.renameThread')}
            </ContextMenu.Item>
            <ContextMenu.Item
              className={menuItem}
              disabled={busy}
              onSelect={() => void apply('pin')}
            >
              <PinIcon className="size-3.5" />
              {t(thread.pinned ? 'sidebar.unpinThread' : 'sidebar.pinThread')}
            </ContextMenu.Item>
            <ContextMenu.Separator className="mx-1 my-1 h-px bg-border" />
            <ContextMenu.Item className={menuItem} onSelect={() => setConnectOpen(true)}>
              <Plug className="size-3.5" />
              {t('connectors.syncToChannel', 'Sync to channel...')}
            </ContextMenu.Item>
            <ContextMenu.Separator className="mx-1 my-1 h-px bg-border" />
            <ContextMenu.Item
              className={cn(
                menuItem,
                'text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive'
              )}
              onSelect={() => setAction('delete')}
            >
              <Trash2 className="size-3.5" />
              {t('sidebar.deleteThread')}
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      {action && (
        <SidebarThreadActionDialog
          thread={thread}
          action={action}
          title={title}
          busy={busy}
          error={error}
          triggerRef={trigger}
          onTitleChange={setTitle}
          onClose={() => setAction(null)}
          onConfirm={() => void apply(action)}
        />
      )}
      {connectOpen && <ThreadConnectDialog thread={thread} onClose={() => setConnectOpen(false)} />}
      {!action && error && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </li>
  )
})
