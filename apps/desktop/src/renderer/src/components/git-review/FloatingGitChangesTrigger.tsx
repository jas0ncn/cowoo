import { FileDiff } from 'lucide-react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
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
      size={totalFiles > 0 ? 'xs' : 'icon-sm'}
      variant="ghost"
      title={isPendingDirect ? undefined : t('diff.title', 'Git Changes')}
      aria-label={t('diff.title', 'Git Changes')}
      aria-expanded={visible}
      aria-controls={FLOATING_CHANGES_ID}
      data-active={visible}
      className="gap-1 data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
      onClick={(event) => onToggle(event.currentTarget)}
    >
      <FileDiff className="size-3.5" />
      {totalFiles > 0 && (
        <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-primary-foreground">
          {totalFiles}
        </span>
      )}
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
