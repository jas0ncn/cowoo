import { resolveThreadFeishuBinding } from '@/lib/thread-connector-state'
import { useConnectorsStore } from '@/state/connectors-store'
import type { Agent, Thread } from '@cowoo/shared'
import { ContextMenu } from 'radix-ui'
import { memo, useRef, useState } from 'react'
import { ThreadConnectDialog } from '@/components/thread/ThreadConnectDialog'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { beginSessionPointerDrag } from '@/state/session-drag-data'
import { countDirtyFileTabsForThread } from '@/state/sidebar-tabs'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

import { SidebarThreadActionDialog } from './SidebarThreadActionDialog'
import { SidebarThreadContextMenu } from './SidebarThreadContextMenu'
import { SidebarThreadDetails } from './SidebarThreadDetails'
import { UnreadCountBadge } from './SidebarStatusBadges'
import { ThreadSubfolderIndicator } from './ThreadSubfolderIndicator'
import { useThreadRowStatus } from './use-thread-row-status'

export const SidebarThreadItem = memo(function SidebarThreadItem({
  thread,
  agentsById,
  active
}: {
  thread: Thread
  agentsById: ReadonlyMap<string, Agent>
  active: boolean
}) {
  const [action, setAction] = useState<'rename' | 'delete' | 'archive-dirty' | null>(null)
  const isConnectorBound = useConnectorsStore(
    (s) => resolveThreadFeishuBinding(s.providers.feishu, thread).kind !== 'none'
  )
  const [connectOpen, setConnectOpen] = useState(false)
  const [dirtyCount, setDirtyCount] = useState(0)
  const [title, setTitle] = useState(thread.title)
  const [request, setRequest] = useState({ busy: false, error: '' })
  const { busy, error } = request
  const trigger = useRef<HTMLButtonElement>(null)
  const draggingRef = useRef(false)
  const store = useWorkspaceStore.getState
  const { RowIcon, running, waiting, unreadCount, waitingSummary, iconLabel, isBusy, isArchived } =
    useThreadRowStatus(thread)

  async function apply(operation: 'pin' | 'rename' | 'delete' | 'archive' | 'unarchive') {
    setRequest({ busy: true, error: '' })
    try {
      if (operation === 'delete') await store().deleteThread(thread)
      else if (operation === 'archive') await store().archiveThread(thread)
      else if (operation === 'unarchive')
        await store().unarchiveThread(thread, { restorePinned: false })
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

  function handleArchiveSelect() {
    const dirty = countDirtyFileTabsForThread(
      useUiShellStore.getState().sessions,
      thread.projectId,
      thread.id
    )
    if (dirty > 0) {
      setDirtyCount(dirty)
      setAction('archive-dirty')
      return
    }
    void apply('archive')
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
                : isArchived
                  ? 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                  : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground'
            )}
          >
            <RowIcon
              strokeWidth={2.5}
              aria-hidden="true"
              className={cn(
                'h-[1lh] w-3.5 shrink-0',
                waiting
                  ? 'text-status-attention'
                  : running
                    ? 'motion-safe:animate-spin text-brand-text'
                    : unreadCount > 0
                      ? 'text-brand-text'
                      : 'opacity-50',
                !active &&
                  !running &&
                  !waiting &&
                  unreadCount === 0 &&
                  !thread.pinned &&
                  'text-muted-foreground'
              )}
            />
            {iconLabel && <span className="sr-only">{iconLabel}</span>}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="flex min-w-0 flex-1 items-center gap-1">
                  <span className="min-w-0 truncate" title={thread.title}>
                    {thread.title}
                  </span>
                  {thread.localWorkspaceSubpath && (
                    <ThreadSubfolderIndicator
                      subpath={thread.localWorkspaceSubpath}
                      active={active}
                    />
                  )}
                </span>
                {unreadCount > 0 && <UnreadCountBadge count={unreadCount} />}
              </span>
              <SidebarThreadDetails
                threadId={thread.id}
                agentsById={agentsById}
                archived={isArchived}
                waiting={waiting}
                waitingSummary={waitingSummary}
              />
            </span>
          </button>
        </ContextMenu.Trigger>
        <SidebarThreadContextMenu
          thread={thread}
          isArchived={isArchived}
          isBusy={isBusy}
          busy={busy}
          onRename={() => {
            setTitle(thread.title)
            setAction('rename')
          }}
          onTogglePin={() => void apply('pin')}
          onArchive={handleArchiveSelect}
          onUnarchive={() => void apply('unarchive')}
          isConnectorBound={isConnectorBound}
          onSyncToChannel={() => setConnectOpen(true)}
          onDelete={() => setAction('delete')}
        />
      </ContextMenu.Root>
      {action && (
        <SidebarThreadActionDialog
          thread={thread}
          action={action}
          title={title}
          dirtyCount={dirtyCount}
          busy={busy}
          error={error}
          triggerRef={trigger}
          onTitleChange={setTitle}
          onClose={() => setAction(null)}
          onConfirm={() => void apply(action === 'archive-dirty' ? 'archive' : action)}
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
