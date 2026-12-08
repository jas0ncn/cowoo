import type { Agent } from '@cowoo/shared'
import { CornerDownRight, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { EMPTY_QUEUE, useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'

interface ComposerQueueDockProps {
  readonly threadId: string
  readonly agents: readonly Agent[]
  readonly isDirectChat?: boolean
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
                <span className="truncate text-xs text-muted-foreground">{item.content}</span>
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
