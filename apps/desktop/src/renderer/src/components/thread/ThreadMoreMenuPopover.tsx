import type { Thread } from '@cowoo/shared'
import { Check, Copy, MoreHorizontal, Plug, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { distillThread } from '@/services/daemon-growth-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ThreadConnectDialog } from './ThreadConnectDialog'

export function ThreadMoreMenuPopover({ thread }: { readonly thread: Thread }) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [menuOpen, setMenuOpen] = useState(false)
  const [connectOpen, setConnectOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [distilling, setDistilling] = useState(false)
  const [distillDone, setDistillDone] = useState(false)

  const isTopicLinked = Boolean(feishu?.topicLinkedThreadIds.includes(thread.id))
  const isBound = Boolean(
    feishu?.bindings.some(
      (b) =>
        (b.scope === 'thread' && b.threadId === thread.id) ||
        (isTopicLinked && b.scope === 'project' && b.projectId === thread.projectId)
    )
  )

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('connectors.moreActions', 'More actions')}
            title={t('connectors.moreActions', 'More actions')}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-48 p-1">
          {!isBound && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                setConnectOpen(true)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition hover:bg-accent"
            >
              <Plug className="size-3.5 text-muted-foreground" />
              <span>{t('connectors.connectToChannelMenu', 'Connect to channel...')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(`cowoo://threads/${thread.id}`).then(() => {
                setCopied(true)
                window.setTimeout(() => {
                  setCopied(false)
                  setMenuOpen(false)
                }, 900)
              })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition hover:bg-accent"
          >
            {copied ? (
              <Check className="size-3.5 text-status-ready" />
            ) : (
              <Copy className="size-3.5 text-muted-foreground" />
            )}
            <span>{t('connectors.copyThreadLink', 'Copy thread link')}</span>
          </button>
          <button
            type="button"
            disabled={!daemon || distilling}
            onClick={() => {
              if (!daemon || distilling) return
              setDistilling(true)
              void distillThread(
                daemon,
                thread.id,
                thread.directAgentId ? { agentId: thread.directAgentId } : {}
              )
                .then(() => {
                  setDistillDone(true)
                  window.setTimeout(() => {
                    setDistillDone(false)
                    setMenuOpen(false)
                  }, 900)
                })
                .catch(() => undefined)
                .finally(() => setDistilling(false))
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
          >
            {distillDone ? (
              <Check className="size-3.5 text-status-ready" />
            ) : (
              <Sparkles
                className={cn('size-3.5 text-muted-foreground', distilling && 'animate-pulse')}
              />
            )}
            <span>
              {distilling
                ? t('growth.distilling', 'Distilling…')
                : t('growth.distillLearning', 'Distill Learning')}
            </span>
          </button>
        </PopoverContent>
      </Popover>

      {connectOpen && <ThreadConnectDialog thread={thread} onClose={() => setConnectOpen(false)} />}
    </>
  )
}
