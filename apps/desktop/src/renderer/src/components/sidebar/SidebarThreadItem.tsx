import type { Agent, Thread } from '@cowoo/shared'
import { Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import { memo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { beginSessionPointerDrag } from '@/state/session-drag-data'
import { useWorkspaceStore } from '@/state/workspace-store'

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
  const [title, setTitle] = useState(thread.title)
  const [request, setRequest] = useState({ busy: false, error: '' })
  const { busy, error } = request
  const trigger = useRef<HTMLButtonElement>(null)
  const draggingRef = useRef(false)
  const store = useWorkspaceStore.getState
  const { RowIcon, running, highlight, iconLabel } = useThreadRowStatus(thread)
  const PinIcon = thread.pinned ? PinOff : Pin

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
              <span className="truncate">{thread.title}</span>
              <SidebarThreadDetails threadId={thread.id} agentsById={agentsById} />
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
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setAction(null)
          }}
        >
          <DialogContent
            className="max-w-sm"
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              trigger.current?.focus()
            }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void apply(action)
              }}
            >
              <DialogTitle>
                {t(action === 'rename' ? 'sidebar.renameThread' : 'sidebar.deleteThread')}
              </DialogTitle>
              {action === 'rename' ? (
                <>
                  <DialogDescription className="sr-only">
                    {t('sidebar.renameThread')}
                  </DialogDescription>
                  <Input
                    className="mt-3"
                    aria-label={t('sidebar.renameThread')}
                    value={title}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={120}
                    required
                  />
                </>
              ) : (
                <DialogDescription className="mt-3">
                  {t('sidebar.deleteThreadHint', { title: thread.title })}
                </DialogDescription>
              )}
              {error && (
                <p role="alert" className="mt-2 text-xs text-destructive">
                  {error}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setAction(null)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant={action === 'delete' ? 'destructive' : 'default'}
                  disabled={busy || (action === 'rename' && !title.trim())}
                >
                  {t(action === 'rename' ? 'common.save' : 'sidebar.deleteThread')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {!action && error && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </li>
  )
})
