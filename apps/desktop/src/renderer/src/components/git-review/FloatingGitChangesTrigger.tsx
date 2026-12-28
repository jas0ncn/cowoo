import { FileDiff } from 'lucide-react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { WorkspaceCountBadge } from '@/components/ui/workspace-count-badge'
import { FLOATING_CHANGES_ID } from './use-changes-drawer-layout'

interface FloatingGitChangesTriggerProps {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly directAgentId: string | null
  readonly totalFiles: number
  readonly visible: boolean
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  onToggle(button: HTMLButtonElement): void
}

export function FloatingGitChangesTrigger({
  projectId,
  threadId,
  directAgentId,
  totalFiles,
  visible,
  triggerRef,
  onToggle
}: FloatingGitChangesTriggerProps) {
  const { t } = useTranslation()
  const isPendingDirect = Boolean(projectId && !threadId && directAgentId)

  const button = (
    <Button
      disabled={!projectId || !threadId}
      ref={triggerRef}
      size="icon"
      variant="ghost"
      title={isPendingDirect ? undefined : t('diff.title', 'Git Changes')}
      aria-label={t('diff.title', 'Git Changes')}
      aria-expanded={visible}
      aria-controls={FLOATING_CHANGES_ID}
      data-active={visible}
      className="group relative data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
      onClick={(event) => onToggle(event.currentTarget)}
    >
      <FileDiff className="size-3.5" />
      <WorkspaceCountBadge count={totalFiles} />
    </Button>
  )

  if (!isPendingDirect) return button

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Wrap disabled button so Chromium delivers hover events to Radix TooltipTrigger. */}
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {t('diff.pendingDirectChatHint', 'Send a first message to view Git changes for this chat')}
      </TooltipContent>
    </Tooltip>
  )
}
