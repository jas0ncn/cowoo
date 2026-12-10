import type { Message } from '@cowoo/shared'
import { Check, Copy, GitBranch, MessageSquarePlus } from 'lucide-react'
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

interface MessageActionBarProps {
  readonly projectId: string
  readonly message: Message
  readonly isDirectChat: boolean
}

export const MessageActionBar = memo(function MessageActionBar({
  projectId,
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
      const thread = ws.threadsByProject[projectId]?.find((item) => item.id === message.threadId)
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
        <span className="cursor-default px-1 text-[11px] tabular-nums text-muted-foreground">
          {shortTime}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{fullTime}</TooltipContent>
    </Tooltip>
  )

  return (
    <div
      className={cn(
        'flex items-center gap-1.5 pb-1 -mt-1 -ml-1',
        isUser ? 'justify-end' : 'justify-start'
      )}
    >
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}

      {isUser && <MessageOriginBadge origin={message.origin} />}

      {isUser && timestampNode}

      {message.content.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={copyLabel}
              className="size-6 text-muted-foreground hover:text-foreground"
              onClick={() => void handleCopy()}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{copyLabel}</TooltipContent>
        </Tooltip>
      )}

      {message.nativeTurnId && !message.turnPending && message.status === 'done' && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={branching}
              aria-label={branchLabel}
              className="size-6 text-muted-foreground hover:text-foreground"
              onClick={() => void handleBranch()}
            >
              <GitBranch className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{branchLabel}</TooltipContent>
        </Tooltip>
      )}

      {isDirectChat && message.content.length > 0 && message.status === 'done' && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={creatingTask}
              aria-label={taskLabel}
              className="size-6 text-muted-foreground hover:text-foreground"
              onClick={() => void handleStartTask()}
            >
              <MessageSquarePlus className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{taskLabel}</TooltipContent>
        </Tooltip>
      )}

      {!isUser &&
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

      {!isUser && message.turnModel && <MessageModelBadge label={message.turnModel} />}

      {!isUser && timestampNode}
    </div>
  )
})
