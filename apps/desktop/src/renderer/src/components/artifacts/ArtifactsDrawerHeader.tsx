import {
  ArtifactCategorySchema,
  type ArtifactCategory,
  type ArtifactTimelineTurn,
  type ThreadArtifactsResponse
} from '@cowoo/shared'
import { ListChecks, Pin, PinOff, RefreshCw, Search, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { artifactCategoryLabel, type ArtifactActorLabel } from './artifact-labels'

export function ArtifactsDrawerHeader({
  data,
  visibleCount,
  category,
  member,
  query,
  selecting,
  archived,
  canPin,
  pinned,
  actorLabel,
  onCategory,
  onMember,
  onQuery,
  onSelect,
  onPin,
  onRefresh
}: {
  data?: ThreadArtifactsResponse
  visibleCount: number
  category: ArtifactCategory | null
  member: string
  query: string
  selecting: boolean
  archived: boolean
  canPin: boolean
  pinned: boolean
  actorLabel: ArtifactActorLabel
  onCategory(value: ArtifactCategory | null): void
  onMember(value: string): void
  onQuery(value: string): void
  onSelect(): void
  onPin(): void
  onRefresh(): void
}) {
  const { t } = useTranslation()
  const [searching, setSearching] = useState(false)
  const actors = new Map(
    data?.turns.map((turn) => [artifactMemberKey(turn), actorLabel(turn.authorKind, turn.agentId)])
  )
  const [membersOpen, setMembersOpen] = useState(false)
  const memberLabel = t('artifacts.members')
  const searchLabel = t('artifacts.search')
  const selectLabel = t('artifacts.select')
  const pinLabel = canPin
    ? t(pinned ? 'artifacts.unpin' : 'artifacts.pin')
    : t('artifacts.pinWider')
  const refreshLabel = t('artifacts.refresh')
  const pill = (value: ArtifactCategory | null, label: string) => (
    <Button
      key={value ?? 'all'}
      size="xs"
      variant="outline"
      aria-pressed={value === category}
      onClick={() => onCategory(value)}
      className={cn(
        'h-[22px] shrink-0 rounded-full px-2 text-[11px]',
        value === category && 'border-brand-text/50 bg-brand-soft text-brand-text'
      )}
    >
      {label}
    </Button>
  )
  return (
    <div className="shrink-0 border-b border-border">
      <div className="flex h-8 items-center gap-0.5 pl-2.5 pr-1.5">
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold">
          {t('artifacts.title')}{' '}
          <span className="font-normal tabular-nums text-muted-foreground">({visibleCount})</span>
        </h2>
        {actors.size > 0 && (
          <Popover open={membersOpen} onOpenChange={setMembersOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={memberLabel}
                title={memberLabel}
                className={cn(member && 'bg-brand-soft text-brand-text')}
              >
                <UsersRound />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              data-artifacts-control
              className="z-50 max-h-60 w-max min-w-38 max-w-60 overflow-auto p-1"
            >
              {[['', memberLabel] as const, ...actors].map(([value, label]) => (
                <Button
                  key={value}
                  variant="ghost"
                  size="xs"
                  aria-pressed={value === member}
                  className="w-full justify-start whitespace-normal data-[state=active]:bg-brand-soft aria-pressed:text-brand-text"
                  onClick={() => {
                    onMember(value)
                    setMembersOpen(false)
                  }}
                >
                  {label}
                </Button>
              ))}
            </PopoverContent>
          </Popover>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          title={searchLabel}
          aria-label={searchLabel}
          aria-expanded={searching}
          onClick={() => {
            if (searching) onQuery('')
            setSearching(!searching)
          }}
        >
          <Search />
        </Button>
        {!archived && (
          <Button
            size="icon-xs"
            variant="ghost"
            title={selectLabel}
            aria-label={selectLabel}
            aria-pressed={selecting}
            onClick={onSelect}
          >
            <ListChecks />
          </Button>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          title={refreshLabel}
          aria-label={refreshLabel}
          onClick={onRefresh}
        >
          <RefreshCw />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          title={pinLabel}
          aria-label={pinLabel}
          disabled={!canPin}
          aria-pressed={pinned}
          onClick={onPin}
        >
          {pinned ? <PinOff /> : <Pin />}
        </Button>
      </div>
      <div className="scroll-fade-right flex h-7 items-start gap-1 overflow-auto px-2 pr-4 [scrollbar-width:none]">
        {pill(null, t('artifacts.all'))}
        {ArtifactCategorySchema.options
          .filter((key) => (data?.categoryCounts[key] ?? 0) > 0 || key === category)
          .map((key) => pill(key, artifactCategoryLabel(t, key)))}
      </div>
      {searching && (
        <div className="px-2 pb-1.5">
          <input
            autoFocus
            aria-label={searchLabel}
            placeholder={searchLabel}
            className="h-6 w-full rounded border border-input bg-background px-2 text-xs"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
        </div>
      )}
    </div>
  )
}

export function artifactMemberKey(turn: ArtifactTimelineTurn) {
  return turn.agentId ?? turn.authorKind
}
