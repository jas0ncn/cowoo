import type { ExternalSessionGroupKey } from '@cowoo/shared'
import { FolderTree, List, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SessionSourceIcon, sessionGroupLabel } from '@/components/thread/SessionSourceIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type { ExternalSessionFilter } from '@/state/external-sessions-client'
import { useExternalSessionsStore } from '@/state/external-sessions-store'

function pillClass(active: boolean) {
  return cn(
    'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
    active
      ? 'border-primary/30 bg-brand-soft text-brand-text'
      : 'border-border/70 bg-background/50 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
  )
}

function ViewModeSwitch() {
  const { t } = useTranslation()
  const viewMode = useExternalSessionsStore((s) => s.viewMode)
  const setViewMode = useExternalSessionsStore((s) => s.setViewMode)
  const modes = [
    {
      id: 'by_project' as const,
      icon: FolderTree,
      label: t('externalSessions.viewByProject', 'Group by project')
    },
    {
      id: 'by_time' as const,
      icon: List,
      label: t('externalSessions.viewByTime', 'Sort by recent')
    }
  ]
  return (
    <div
      role="radiogroup"
      aria-label={t('externalSessions.sidebarTitle', 'External Sessions')}
      className="inline-flex h-7.5 shrink-0 items-center rounded-lg border border-border/70 bg-muted/60 p-0.5"
    >
      {modes.map((mode) => {
        const Icon = mode.icon
        const checked = viewMode === mode.id
        return (
          <Tooltip key={mode.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={mode.label}
                onClick={() => setViewMode(mode.id)}
                className={cn(
                  'inline-flex size-6 items-center justify-center rounded-md transition',
                  checked
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{mode.label}</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}

function SourcePills({
  groups,
  selected,
  onSelect
}: {
  groups: readonly ExternalSessionGroupKey[]
  selected: ExternalSessionFilter
  onSelect: (next: ExternalSessionFilter) => void
}) {
  const { t } = useTranslation()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [showFade, setShowFade] = useState(false)
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const update = () => setShowFade(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
    update()
    el.addEventListener('scroll', update)
    return () => el.removeEventListener('scroll', update)
  }, [groups])
  if (groups.length === 0) return null
  return (
    <div className="relative">
      <div
        ref={scrollerRef}
        role="group"
        aria-label={t('externalSessions.sidebarTitle', 'External Sessions')}
        className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          type="button"
          aria-pressed={selected === 'all'}
          onClick={() => onSelect('all')}
          className={pillClass(selected === 'all')}
        >
          {t('externalSessions.filterAll', 'All')}
        </button>
        {groups.map((group) => (
          <button
            key={group}
            type="button"
            aria-pressed={selected === group}
            onClick={() => onSelect(group)}
            className={pillClass(selected === group)}
          >
            <SessionSourceIcon source={group} className="size-3" />
            <span>{sessionGroupLabel(group)}</span>
          </button>
        ))}
      </div>
      {showFade && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-sidebar to-transparent"
        />
      )}
    </div>
  )
}

export function SidebarExternalSessionControls({
  filterGroups,
  selectedGroup,
  onSelectGroup
}: {
  filterGroups: readonly ExternalSessionGroupKey[]
  selectedGroup: ExternalSessionFilter
  onSelectGroup: (next: ExternalSessionFilter) => void
}) {
  const { t } = useTranslation()
  const query = useExternalSessionsStore((s) => s.externalQuery)
  const setQuery = useExternalSessionsStore((s) => s.setExternalQuery)
  return (
    <div className="sticky -top-1.5 z-10 -mx-2 space-y-1.5 bg-sidebar px-2 pt-1.5 pb-2">
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault()
                setQuery('')
              }
            }}
            placeholder={t(
              'externalSessions.searchPlaceholder',
              'Search projects or sessions…'
            )}
            aria-label={t(
              'externalSessions.searchPlaceholder',
              'Search projects or sessions…'
            )}
            className="h-7.5 w-full rounded-lg border border-border/70 bg-background/70 pr-7 pl-7.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label={t('common.clear', 'Clear')}
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        <ViewModeSwitch />
      </div>
      <SourcePills groups={filterGroups} selected={selectedGroup} onSelect={onSelectGroup} />
    </div>
  )
}
