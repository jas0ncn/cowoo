import { PanelLeftClose } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface SidebarHeaderProps {
  onCollapse(): void
}

export function SidebarHeader({ onCollapse }: SidebarHeaderProps) {
  const { t } = useTranslation()

  return (
    <div className="titlebar-drag flex items-center justify-between pr-2 [.mac-full-screen_&]:pl-3">
      <div className="flex min-w-0 items-center">
        <div className="traffic-light-pad" />
        <span className="titlebar-no-drag text-[13px] font-semibold tracking-tight text-foreground">
          {t('app.name', 'Cowoo')}
        </span>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost-sidebar"
            size="icon-sm"
            onClick={onCollapse}
            className="titlebar-no-drag"
          >
            <PanelLeftClose className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('sidebar.collapse', 'Collapse Sidebar')}</TooltipContent>
      </Tooltip>
    </div>
  )
}
