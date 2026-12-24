import { WooToday } from './planner/WooToday'
import { WooReviewStatus } from './WooReviewStatus'
import { Sun, CalendarCheck2, ContactRound, PanelRightClose } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { RightSidebarHandle } from '@/app-shell/RightSidebarHandle'
import { MIN_RIGHT_WIDTH, useSidebarResize } from '@/app-shell/use-sidebar-resize'
import { cn } from '@/lib/class-names'
import { useWorkspaceStore } from '@/state/workspace-store'
import { MemoryPanel } from '../memory/MemoryPanel'
import { Button } from '../ui/button'
import { PlanPanel } from './planner/PlanPanel'
import { usePlans } from './planner/plan-client'

export type WooPanel = 'today' | 'plans' | 'about' | null

export function WooSidebar({
  panel,
  focus,
  change
}: {
  panel: WooPanel
  focus?: { id: string }
  change: (panel: WooPanel) => void
}) {
  const { t } = useTranslation()
  const sizing = useSidebarResize('woo')
  const daemon = useWorkspaceStore((s) => s.daemon)
  const unread = usePlans((s) => s.unread.length)
  const open = panel !== null
  return (
    <aside
      id="woo-sidebar"
      aria-hidden={!open}
      inert={!open}
      data-open={open}
      data-resizing={sizing.isResizing}
      style={{ width: open ? sizing.width + 'vw' : 0, minWidth: open ? MIN_RIGHT_WIDTH : 0 }}
      className="relative max-w-[48%] shrink-0 opacity-0 transition-[width,opacity] duration-200 ease-out data-[open=false]:overflow-clip data-[open=true]:opacity-100 data-[resizing=true]:transition-none motion-reduce:transition-none @max-[680px]/desk:[&>[role=separator]]:hidden @max-[680px]/desk:absolute @max-[680px]/desk:inset-y-0 @max-[680px]/desk:right-0 @max-[680px]/desk:z-20 @max-[680px]/desk:max-w-full @max-[680px]/desk:bg-sidebar @max-[680px]/desk:data-[open=true]:w-[min(360px,100%)]! @max-[680px]/desk:data-[open=true]:min-w-0! @max-[680px]/desk:data-[open=true]:shadow-xl @max-[680px]/desk:pl-2"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          event.currentTarget.contains(event.target as Node)
        )
          change(null)
      }}
    >
      {open && (
        <>
          <Tabs.Root
            value={panel}
            onValueChange={(value) =>
              change(value === 'today' ? 'today' : value === 'about' ? 'about' : 'plans')
            }
            className="@container flex h-full flex-col"
          >
            <div className="titlebar-drag flex shrink-0 items-center gap-1 pr-1.5">
              <Tabs.List
                aria-label={t('sidebar.tools')}
                className="flex min-w-0 flex-1 items-center gap-1"
              >
                {(
                  [
                    ['today', Sun, t('wooPlan.today'), 'text-orange-600 dark:text-amber-400'],
                    [
                      'plans',
                      CalendarCheck2,
                      t('woo.followUps'),
                      'text-blue-600 dark:text-blue-400'
                    ],
                    [
                      'about',
                      ContactRound,
                      t('woo.aboutMe'),
                      'text-violet-600 dark:text-violet-400'
                    ]
                  ] as const
                ).map(([value, Icon, label, iconColor]) => (
                  <Tabs.Trigger key={value} value={value} asChild autoFocus={panel === value}>
                    <Button
                      variant="ghost"
                      size="sm"
                      title={label}
                      className="titlebar-no-drag min-w-0 shrink gap-1 px-2 text-muted-foreground data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs"
                    >
                      <Icon className={cn('hidden @[370px]:block', iconColor)} />
                      <span className="truncate">{label}</span>
                      {value === 'plans' && unread > 0 && (
                        <span className="size-1.5 shrink-0 rounded-full bg-amber-400" />
                      )}
                    </Button>
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
              <Button
                className="titlebar-no-drag"
                variant="ghost"
                size="icon-sm"
                title={t('sidebar.collapseRight')}
                aria-label={t('sidebar.collapseRight')}
                onClick={() => change(null)}
              >
                <PanelRightClose />
              </Button>
            </div>
            <Tabs.Content
              value="today"
              className="workspace-panel flex min-h-0 flex-1 flex-col overflow-hidden outline-none"
            >
              <WooToday showAll={() => change('plans')} />
            </Tabs.Content>
            <Tabs.Content
              value="plans"
              forceMount
              className="workspace-panel flex min-h-0 flex-1 flex-col overflow-hidden outline-none data-[state=inactive]:hidden"
            >
              <PlanPanel active={panel === 'plans'} />
            </Tabs.Content>
            <Tabs.Content
              value="about"
              className="workspace-panel flex min-h-0 flex-1 flex-col overflow-hidden outline-none"
            >
              <MemoryPanel key={daemon?.instanceId ?? daemon?.startedAt} focus={focus} />
              <WooReviewStatus />
            </Tabs.Content>
          </Tabs.Root>
          <RightSidebarHandle {...sizing} />
        </>
      )}
    </aside>
  )
}
