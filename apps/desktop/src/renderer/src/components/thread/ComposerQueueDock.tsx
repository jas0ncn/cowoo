import { isImageAttachment, type Agent, type MessageAttachment } from '@cowoo/shared'
import { CornerDownRight, Image, Paperclip, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EMPTY_QUEUE, useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { splitFileName } from './file-attachment-meta'

interface ComposerQueueDockProps {
  readonly threadId: string
  readonly agents: readonly Agent[]
  readonly isDirectChat?: boolean
}

function QueueAttachmentPill({
  attachments,
  hasContent
}: {
  readonly attachments: readonly MessageAttachment[]
  readonly hasContent: boolean
}) {
  const { t } = useTranslation()
  if (attachments.length === 0) return null
  const allImages = attachments.every(isImageAttachment)
  const Icon = allImages ? Image : Paperclip
  const first = attachments[0]!
  const { stem, ext } = splitFileName(first.name)
  let label: React.ReactNode
  if (!hasContent) {
    label =
      attachments.length === 1 ? (
        <span className="flex min-w-0 items-baseline">
          <span className="truncate">{stem}</span>
          <span className="shrink-0">{ext}</span>
        </span>
      ) : (
        <span className="flex min-w-0 items-baseline">
          <span className="truncate">{stem}</span>
          <span className="shrink-0">
            {ext} +{attachments.length - 1}
          </span>
        </span>
      )
  } else if (attachments.length === 1) {
    label = (
      <span className="flex max-w-[120px] min-w-0 items-baseline">
        <span className="truncate">{stem}</span>
        <span className="shrink-0">{ext}</span>
      </span>
    )
  } else {
    label = t('attachments.queueCount', {
      count: attachments.length,
      defaultValue: '{{count}} files'
    })
  }
  const names = attachments.map((item) => item.name)
  const shown = names.slice(0, 5)
  const rest = names.length - shown.length

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex max-w-[160px] shrink-0 items-center gap-1 rounded-md border border-border/70 bg-muted/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          <Icon className="size-3 shrink-0" />
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64">
        <ul className="space-y-0.5">
          {shown.map((name) => (
            <li key={name} className="break-all">
              {name}
            </li>
          ))}
          {rest > 0 && <li>{t('attachments.andMore', 'and {{count}} more', { count: rest })}</li>}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}

export function ComposerQueueDock({ threadId, agents, isDirectChat }: ComposerQueueDockProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const queue = useThreadMessagesStore((s) =>
    threadId ? (s.queueByThread[threadId] ?? EMPTY_QUEUE) : EMPTY_QUEUE
  )
  const loadQueue = useThreadMessagesStore((s) => s.loadQueue)
  const steerQueuedTurn = useThreadMessagesStore((s) => s.steerQueuedTurn)
  const removeQueuedTurn = useThreadMessagesStore((s) => s.removeQueuedTurn)
  const [steeringId, setSteeringId] = useState<string | null>(null)

  useEffect(() => {
    if (daemon && threadId) {
      void loadQueue(daemon, threadId)
    }
  }, [daemon, loadQueue, threadId])

  if (queue.length === 0) return null

  return (
    <div className="mb-2 overflow-hidden rounded-xl border border-border/65 bg-card">
      <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
        <span>{t('workspace.queuedHeader', { count: queue.length })}</span>
      </div>
      <div className="divide-y divide-border/50">
        {queue.map((item) => {
          const agent = agents.find((a) => a.id === item.targetAgentId)
          const isSteering = steeringId === item.id
          const attachments = item.attachments ?? []
          const hasContent = item.content.trim().length > 0
          return (
            <div key={item.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {!isDirectChat && agent && (
                  <AgentAvatar agent={agent} className="size-4 shrink-0 text-[9px]" />
                )}
                {!isDirectChat && agent && (
                  <span className="shrink-0 text-xs font-medium text-foreground">
                    @{agent.name}
                  </span>
                )}
                <QueueAttachmentPill attachments={attachments} hasContent={hasContent} />
                {hasContent && (
                  <span className="truncate text-xs text-muted-foreground">{item.content}</span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!daemon || isSteering}
                  className="h-6 gap-1 rounded-full px-2.5 text-[11px]"
                  onClick={() => {
                    if (!daemon) return
                    setSteeringId(item.id)
                    void steerQueuedTurn(daemon, threadId, item.id).finally(() =>
                      setSteeringId(null)
                    )
                  }}
                >
                  <CornerDownRight className="size-3" />
                  <span>{t('workspace.steer', 'Steer')}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={!daemon}
                  aria-label={t('common.delete', 'Delete')}
                  onClick={() => daemon && void removeQueuedTurn(daemon, threadId, item.id)}
                >
                  <X className="size-3" />
                </Button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
