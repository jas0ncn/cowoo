import type { Project } from '@cowoo/shared'
import { FolderOpen, MessageSquarePlus } from 'lucide-react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PopoverDismiss } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'

const HOVER_OPEN_DELAY_MS = 120
const HOVER_CLOSE_DELAY_MS = 150

interface NewThreadMenuButtonProps {
  readonly project: Project
  onCreateDefault(): void
  onPickExistingDir(): void
}

export function NewThreadMenuButton({
  project,
  onCreateDefault,
  onPickExistingDir
}: NewThreadMenuButtonProps) {
  const { t } = useTranslation()
  const supportsLocalSubdir = project.defaultWorkspaceMode === 'local' && project.repos.length > 0
  const [open, setOpen] = useState(false)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  useEffect(() => clearTimers, [])

  const scheduleOpen = () => {
    clearTimers()
    openTimerRef.current = window.setTimeout(() => setOpen(true), HOVER_OPEN_DELAY_MS)
  }

  const scheduleClose = () => {
    clearTimers()
    closeTimerRef.current = window.setTimeout(() => setOpen(false), HOVER_CLOSE_DELAY_MS)
  }

  if (!supportsLocalSubdir) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost-sidebar"
            size="icon-sm"
            aria-label={t('sidebar.newThread', 'New Thread')}
            onClick={onCreateDefault}
            className="size-6"
          >
            <MessageSquarePlus className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{t('sidebar.newThread', 'New Thread')}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        <Button
          variant="ghost-sidebar"
          size="icon-sm"
          aria-label={t('sidebar.newThread', 'New Thread')}
          aria-haspopup="menu"
          aria-expanded={open}
          onMouseEnter={scheduleOpen}
          onMouseLeave={scheduleClose}
          onClick={() => {
            clearTimers()
            setOpen(false)
            onCreateDefault()
          }}
          className={cn('size-6', open && 'bg-sidebar-accent text-foreground')}
        >
          <MessageSquarePlus className="size-3.5" />
        </Button>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          side="bottom"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onMouseEnter={clearTimers}
          onMouseLeave={scheduleClose}
          className="z-50 min-w-[196px] w-max max-w-[260px] rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl outline-none animate-in fade-in-0 zoom-in-95"
        >
          <PopoverDismiss />
          <div
            role="menu"
            aria-label={t('sidebar.newThread', 'New Thread')}
            className="space-y-0.5"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                clearTimers()
                setOpen(false)
                onCreateDefault()
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-accent"
            >
              <span className="flex min-w-0 items-center gap-2">
                <MessageSquarePlus className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">
                  {t('localWorkspace.createInProjectRoot', 'New Thread')}
                </span>
              </span>
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                {t('common.default', 'Default')}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                clearTimers()
                setOpen(false)
                onPickExistingDir()
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-accent"
            >
              <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">
                {t('localWorkspace.pickProjectFolder', 'New in Subfolder')}
              </span>
            </button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
