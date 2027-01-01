import type { Message } from '@cowoo/shared'
import { quoteMessage, setComposerQuote } from '@/state/composer-quotes'
import { Check, Copy, Quote, GitBranch, MessageSquarePlus } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useWorkspaceStore } from '@/state/workspace-store'
import { formatMessageMarkdownForCopy } from './message-copy-markdown'
import { formatFullMessageTimestamp, formatMessageTimestamp } from './message-timestamp'
import { DistillMessageButton } from './DistillMessageButton'
import { MessageModelBadge } from './MessageModelBadge'
import { MessageOriginBadge } from './MessageOriginBadge'
import { TelegramDeliveryBadge } from './TelegramDeliveryBadge'

interface MessageActionBarProps {
  readonly quoteKey?: string
  readonly projectId: string | null
  readonly message: Message
  readonly isDirectChat: boolean
}

export const MessageActionBar = memo(function MessageActionBar({
  projectId,
  quoteKey,
  message,
  isDirectChat
}: MessageActionBarProps) {
  const { t, i18n } = useTranslation()
  const [copied, setCopied] = useState(false)
  const [branching, setBranching] = useState(false)
  const [creatingTask, setCreatingTask] = useState(false)
  const [error, setError] = useState('')
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const isUser = message.senderType === 'user'
  const quoteLabel = t('workspace.quoteMessage')
  const locale = i18n.resolvedLanguage || i18n.language || 'en'
  const timestamp = message.completedAt ?? message.createdAt
  const shortTime = formatMessageTimestamp(timestamp, locale)
  const fullTime = formatFullMessageTimestamp(timestamp, locale)

  const copyLabel = copied
    ? t('workspace.copiedMarkdown', 'Copied')
    : t('workspace.copyMarkdown', 'Copy markdown')
  const branchLabel = t('workspace.branchFromMessage', 'Branch into new thread')
  const taskLabel = t('agent.startTask', 'Draft a project task from this message')

  const handleCopy = async () => {
    try {
      const ws = useWorkspaceStore.getState()
      const project = ws.projects.find((item) => item.id === projectId)
      const thread = projectId
        ? ws.threadsByProject[projectId]?.find((item) => item.id === message.threadId)
        : undefined
      await navigator.clipboard.writeText(
        formatMessageMarkdownForCopy(message.content, { project, thread })
      )
      setCopied(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleBranch = async () => {
    setBranching(true)
    setError('')
    try {
      await useWorkspaceStore.getState().branchThread(message.threadId, message.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBranching(false)
    }
  }

  const handleStartTask = async () => {
    if (!projectId) return
    setCreatingTask(true)
    setError('')
    try {
      await useWorkspaceStore.getState().createThread(projectId, undefined, message.content)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreatingTask(false)
    }
  }

  const timestampNode = (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="shrink-0 whitespace-nowrap cursor-default px-1 text-[11px] tabular-nums">
          {shortTime}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{fullTime}</TooltipContent>
    </Tooltip>
  )

  return (
    <div
      className={cn(
        'flex items-center gap-1.5 pb-1 -mt-2 -ml-1 text-muted-foreground/85 dark:text-muted-foreground',
        isUser ? 'justify-end' : 'justify-start'
      )}
    >
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}

      {!isUser && timestampNode}
      <div className="pointer-events-none flex items-center gap-1.5 opacity-0 motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out group-hover/message:pointer-events-auto group-hover/message:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        {!isUser && message.turnModel && <MessageModelBadge label={message.turnModel} />}

        {quoteKey && message.status === 'done' && message.content && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="size-5 text-muted-foreground"
                aria-label={quoteLabel}
                onClick={() => {
                  setComposerQuote(quoteKey, quoteMessage(message))
                }}
              >
                <Quote className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{quoteLabel}</TooltipContent>
          </Tooltip>
        )}
        {message.content.length > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={copyLabel}
                className="size-5 text-muted-foreground hover:text-foreground"
                onClick={() => void handleCopy()}
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{copyLabel}</TooltipContent>
          </Tooltip>
        )}
        {projectId &&
          !isUser &&
          message.senderAgentId &&
          message.content.length > 0 &&
          message.status === 'done' &&
          !message.turnPending && (
            <DistillMessageButton
              threadId={message.threadId}
              agentId={message.senderAgentId}
              onError={setError}
            />
          )}
        {projectId && message.nativeTurnId && !message.turnPending && message.status === 'done' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={branching}
                aria-label={branchLabel}
                className="size-5 text-muted-foreground hover:text-foreground"
                onClick={() => void handleBranch()}
              >
                <GitBranch className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{branchLabel}</TooltipContent>
          </Tooltip>
        )}

        {projectId &&
          isDirectChat &&
          !message.turnPending &&
          message.content.length > 0 &&
          message.status === 'done' && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={creatingTask}
                  aria-label={taskLabel}
                  className="size-5 text-muted-foreground hover:text-foreground"
                  onClick={() => void handleStartTask()}
                >
                  <MessageSquarePlus className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{taskLabel}</TooltipContent>
            </Tooltip>
          )}
      </div>
      {isUser && <MessageOriginBadge origin={message.origin} />}
      {message.senderType === 'agent' && <TelegramDeliveryBadge messageId={message.id} />}
      {isUser && timestampNode}
    </div>
  )
})
