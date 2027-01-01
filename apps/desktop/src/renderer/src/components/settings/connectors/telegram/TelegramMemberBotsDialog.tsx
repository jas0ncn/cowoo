import type { TelegramBotSummary } from '@cowoo/shared'
import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { useConnectorDirectory } from '../use-connector-directory'
import { TelegramBotConfiguration } from './TelegramBotConfiguration'
import { telegramBotStatus } from './telegram-copy'

interface TelegramMemberBotsProps {
  readonly bots: readonly TelegramBotSummary[]
  readonly initialAgentId?: string
}

export function TelegramMemberBotsDialog(props: TelegramMemberBotsProps) {
  const { t } = useTranslation()

  return (
    <Dialog defaultOpen={Boolean(props.initialAgentId)}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="xs">
          {t('telegram.customize', 'Customize')}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-w-xl flex-col" aria-describedby={undefined}>
        <DialogHeader className="shrink-0">
          <DialogTitle>{t('telegram.memberAgentBots', 'Member Agent Bots')}</DialogTitle>
        </DialogHeader>
        <TelegramMemberBotsList {...props} />
      </DialogContent>
    </Dialog>
  )
}

function TelegramMemberBotsList({ bots, initialAgentId }: TelegramMemberBotsProps) {
  const { t } = useTranslation()
  const directory = useConnectorDirectory()
  const [expandedAgentId, setExpandedAgentId] = useState(initialAgentId)
  const initialRow = useRef<HTMLButtonElement>(null)
  const activeAgents = Array.from(directory.agentsById.values()).filter(
    (agent) =>
      agent.archivedAt == null &&
      (agent.scope === 'global' || (agent.projectId && directory.projectsById.has(agent.projectId)))
  )
  const botsByAgent = new Map(
    bots.filter((bot) => bot.role === 'agent').map((bot) => [bot.agentId, bot])
  )
  const disabled = directory.loading || Boolean(directory.error)

  useEffect(() => {
    if (disabled || !initialAgentId || expandedAgentId !== initialAgentId) return
    initialRow.current?.scrollIntoView({ block: 'nearest' })
    initialRow.current?.focus({ preventScroll: true })
  }, [disabled, expandedAgentId, initialAgentId])

  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain">
      {directory.error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 py-2 text-xs text-destructive"
        >
          {t('telegram.directoryFailed', 'Could not load agents. Retry to choose an agent.')}
          <Button variant="outline" size="xs" onClick={directory.refresh}>
            {t('connectors.retry', 'Retry')}
          </Button>
        </div>
      )}
      {directory.loading && activeAgents.length === 0 && (
        <p role="status" className="py-2 text-xs text-muted-foreground">
          {t('common.loading', 'Loading')}
        </p>
      )}
      {!disabled && activeAgents.length === 0 && (
        <p className="py-2 text-xs text-muted-foreground">
          {t('connectors.noUnboundAgents', 'No active agents are available to bind.')}
        </p>
      )}
      {activeAgents.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {activeAgents.map((agent) => {
            const bot = botsByAgent.get(agent.id) ?? null
            const expanded = expandedAgentId === agent.id
            const panelId = `telegram-member-bot-${agent.id}`
            const scope =
              agent.scope === 'global'
                ? t('connectors.globalAgentScope', 'Global')
                : agent.projectId && directory.projectsById.get(agent.projectId)?.name
            return (
              <li key={agent.id}>
                <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <AgentAvatar agent={agent} size="sm" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-words text-sm font-medium">{agent.name}</span>
                        <Badge
                          variant={
                            bot?.status === 'connected'
                              ? 'ready'
                              : bot?.issue
                                ? 'attention'
                                : 'neutral'
                          }
                        >
                          {telegramBotStatus(t, bot)}
                        </Badge>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {[scope, bot && `@${bot.username}`].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                  <Button
                    ref={agent.id === initialAgentId ? initialRow : undefined}
                    variant="ghost"
                    size="xs"
                    disabled={disabled}
                    aria-label={t('agent.configureNamed', 'Configure {{name}}', {
                      name: agent.name
                    })}
                    aria-expanded={expanded}
                    aria-controls={expanded ? panelId : undefined}
                    onClick={() => setExpandedAgentId(expanded ? undefined : agent.id)}
                  >
                    {t('connectors.configureAgentBot', 'Configure')}
                    <ChevronDown className={cn('size-3.5', expanded && 'rotate-180')} />
                  </Button>
                </div>
                {expanded && (
                  <div id={panelId} className="border-t border-border/75 px-3">
                    <TelegramBotConfiguration
                      bot={bot}
                      agent={agent}
                      projects={directory.projects}
                      disabled={disabled}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
