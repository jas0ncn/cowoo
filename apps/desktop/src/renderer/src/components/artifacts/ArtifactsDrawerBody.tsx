import type {
  Agent,
  ArtifactCategory,
  ArtifactRevisionMatchTarget,
  ThreadArtifact,
  ThreadArtifactsResponse
} from '@cowoo/shared'
import { useMemo, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { ArtifactActorLabel } from './artifact-labels'
import {
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  filterArtifactMemberGroups,
  filterArtifacts,
  filterArtifactTimelineTurns
} from './artifact-list-selectors'
import { ArtifactsByMemberView } from './ArtifactsByMemberView'
import { ArtifactsEmptyState } from './ArtifactsEmptyState'
import { ArtifactsFilesView } from './ArtifactsFilesView'
import { useArtifactsFilesViewMode } from './ArtifactFilesViewModeToggle'
import { ArtifactsSearchBar } from './ArtifactsSearchBar'
import { ArtifactsTimelineView } from './ArtifactsTimelineView'
import {
  ArtifactsHeaderActions,
  ArtifactsViewTabs,
  type ArtifactsViewTab
} from './ArtifactsVariantControls'

export function ArtifactsDrawerBody({
  data,
  agents,
  threadId,
  activePath,
  archived,
  selecting,
  selected,
  query,
  selectedActorKeys,
  canPin,
  pinned,
  actorLabel,
  onQuery,
  onToggleActor,
  onClearSearch,
  onPin,
  onOpen,
  onDismiss,
  onReference
}: {
  data?: ThreadArtifactsResponse
  agents: readonly Agent[]
  threadId: string
  activePath?: string | null
  archived: boolean
  selecting: boolean
  selected: ReadonlySet<string>
  query: string
  selectedActorKeys: readonly string[]
  canPin: boolean
  pinned: boolean
  actorLabel: ArtifactActorLabel
  onQuery(value: string): void
  onToggleActor(memberKey: string): void
  onClearSearch(): void
  onPin(): void
  onOpen(
    artifact: ThreadArtifact,
    event: MouseEvent,
    pin: boolean,
    revisionTarget?: ArtifactRevisionMatchTarget | null
  ): void
  onDismiss(artifact: ThreadArtifact): void
  onReference(artifacts: readonly ThreadArtifact[], ask: boolean): void
}) {
  const { t } = useTranslation()
  const [view, setView] = useState<ArtifactsViewTab>('members')
  const [filesViewMode, setFilesViewMode] = useArtifactsFilesViewMode()
  const [coreOnly, setCoreOnly] = useState(false)
  const [category, setCategory] = useState<ArtifactCategory | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)

  const memberSuggestionPool = useMemo(
    () =>
      buildArtifactMemberGroups(
        filterArtifacts(data?.artifacts ?? [], { coreOnly, category, query: '', actorLabel })
      ),
    [data?.artifacts, coreOnly, category, actorLabel]
  )
  const viewFilter = useMemo(
    () => ({ query, actorKeys: selectedActorKeys, actorLabel }),
    [query, selectedActorKeys, actorLabel]
  )
  const artifacts = useMemo(
    () => filterArtifacts(data?.artifacts ?? [], { coreOnly, category, ...viewFilter }),
    [data?.artifacts, coreOnly, category, viewFilter]
  )
  const turns = useMemo(
    () => filterArtifactTimelineTurns(buildArtifactTimelineTurns(artifacts), viewFilter),
    [artifacts, viewFilter]
  )
  const memberGroups = useMemo(
    () => filterArtifactMemberGroups(buildArtifactMemberGroups(artifacts), viewFilter),
    [artifacts, viewFilter]
  )
  const activeCount = artifacts.filter((a) => a.status !== 'deleted').length
  const totalCount = data?.totalCount ?? 0
  const hasSearchFilter = Boolean(query) || selectedActorKeys.length > 0
  const hiddenByCoreCount =
    coreOnly && !hasSearchFilter && !category && activeCount === 0 && totalCount > 0
      ? totalCount
      : 0

  const rowInteraction = {
    agents,
    activePath,
    archived,
    selecting,
    selected,
    actorLabel,
    onOpen,
    onDismiss,
    onReference
  }

  const countText =
    totalCount > 0
      ? coreOnly || hasSearchFilter
        ? `${activeCount}/${totalCount}`
        : String(totalCount)
      : null

  return (
    <>
      <div className="shrink-0 border-b border-border">
        <div className="flex h-9 items-center justify-between gap-2 px-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              {t('artifacts.title')}
            </span>
            {countText && (
              <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
                {countText}
              </span>
            )}
          </div>
          <ArtifactsHeaderActions
            searchActive={searchOpen || hasSearchFilter}
            showFilesViewMode={view === 'files'}
            filesViewMode={filesViewMode}
            canPin={canPin}
            pinned={pinned}
            onToggleSearch={() => setSearchOpen((open) => !open)}
            onToggleFilesViewMode={() =>
              setFilesViewMode(filesViewMode === 'tree' ? 'list' : 'tree')
            }
            onPin={onPin}
          />
        </div>

        <ArtifactsViewTabs value={view} ariaLabel={t('artifacts.title')} onChange={setView} />

        <div className="px-2.5 pb-2">
          <button
            type="button"
            aria-pressed={coreOnly}
            data-core-only-toggle
            className={cn(
              'inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium whitespace-nowrap transition-colors',
              coreOnly
                ? 'border-brand-text/35 bg-brand-soft text-brand-text'
                : 'border-border/80 bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
            onClick={() => {
              setCoreOnly((prev) => !prev)
              setCategory(null)
            }}
          >
            {t('artifacts.coreOnly')}
          </button>
        </div>

        {(searchOpen || hasSearchFilter) && (
          <div className="px-2.5 pb-2">
            <ArtifactsSearchBar
              query={query}
              selectedActorKeys={selectedActorKeys}
              memberGroups={memberSuggestionPool}
              agents={agents}
              actorLabel={actorLabel}
              showSuggestions={searchOpen}
              onQuery={onQuery}
              onToggleActor={onToggleActor}
              onClearAll={onClearSearch}
            />
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-2 py-1.5">
        {artifacts.length === 0 ? (
          <ArtifactsEmptyState
            data={data}
            filtered={Boolean(hasSearchFilter || category)}
            hiddenByCoreCount={hiddenByCoreCount}
            onShowAllChanges={() => setCoreOnly(false)}
          />
        ) : view === 'files' ? (
          <ArtifactsFilesView artifacts={artifacts} viewMode={filesViewMode} {...rowInteraction} />
        ) : view === 'members' ? (
          <ArtifactsByMemberView groups={memberGroups} {...rowInteraction} />
        ) : (
          <ArtifactsTimelineView turns={turns} threadId={threadId} {...rowInteraction} />
        )}
      </div>
    </>
  )
}
