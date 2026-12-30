import { CircleHelp, MoreHorizontal } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { menuSurfaceClass } from '@/components/thread/PermissionMenu'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function AgentProfileHeader({
  title,
  isLead,
  leadLocked,
  onLeadChange,
  onArchive,
  disabled
}: {
  readonly title: string
  readonly isLead: boolean
  readonly leadLocked: boolean
  readonly onLeadChange: (value: boolean) => void
  readonly onArchive?: () => void
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const hint = t('agent.projectLeadHint', 'What is a Project Lead?')
  return (
    <header className="flex shrink-0 items-center justify-between gap-3 px-4 py-2.5">
      <h2 title={title} className="min-w-0 truncate text-sm font-semibold">
        {title}
      </h2>
      <div className="flex shrink-0 items-center gap-2 text-xs font-medium text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          {t('agent.projectManager', 'Project Lead')}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={hint}
                className="rounded-full transition hover:text-foreground"
              >
                <CircleHelp className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-64">
              {hint}
            </TooltipContent>
          </Tooltip>
        </span>
        <Switch
          checked={isLead}
          disabled={leadLocked || disabled}
          onCheckedChange={onLeadChange}
          aria-label={t('agent.projectManager', 'Project Lead')}
        />
        {onArchive && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={disabled}
                aria-label={t('agent.moreActions', 'More actions')}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={6} className={menuSurfaceClass}>
                <DropdownMenu.Item
                  onSelect={onArchive}
                  className="flex min-h-7 cursor-pointer items-center rounded-md px-2 py-1 text-[13px] text-destructive outline-none data-[highlighted]:bg-destructive/10"
                >
                  {t('agent.archive', 'Archive')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>
    </header>
  )
}
