import {
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronDown,
  ChevronUp,
  Filter,
  Highlighter
} from 'lucide-react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactIconButton } from './ArtifactIconButton'
import { ArtifactSearchInput } from './ArtifactSearchInput'

export function StructuredTreeToolbar({
  inputRef,
  query,
  onQuery,
  filter,
  onFilter,
  matchCount,
  matchIndex,
  searching,
  nodeCount,
  onStep,
  onExpand,
  onCollapse
}: {
  inputRef: RefObject<HTMLInputElement | null>
  query: string
  onQuery(query: string): void
  filter: boolean
  onFilter(filter: boolean): void
  matchCount: number
  matchIndex: number
  searching: boolean
  nodeCount: number
  onStep(step: number): void
  onExpand(): void
  onCollapse(): void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-0.5 border-b border-border bg-muted/35 px-1.5">
      <ArtifactSearchInput
        inputRef={inputRef}
        label={t('artifactPreview.searchTree', 'Search keys or values')}
        value={query}
        onChange={onQuery}
        onStep={filter ? undefined : onStep}
      />
      <div className="flex shrink-0">
        <ArtifactIconButton
          label={t('artifactPreview.filter', 'Filter matches')}
          aria-pressed={filter}
          className={filter ? 'bg-accent' : undefined}
          onClick={() => onFilter(true)}
        >
          <Filter />
        </ArtifactIconButton>
        <ArtifactIconButton
          label={t('artifactPreview.highlight', 'Highlight matches')}
          aria-pressed={!filter}
          className={!filter ? 'bg-accent' : undefined}
          onClick={() => onFilter(false)}
        >
          <Highlighter />
        </ArtifactIconButton>
      </div>
      {searching && !filter && (
        <div className="flex shrink-0">
          <ArtifactIconButton
            label={t('artifactPreview.previousMatch', 'Previous match')}
            disabled={!matchCount}
            onClick={() => onStep(-1)}
          >
            <ChevronUp />
          </ArtifactIconButton>
          <ArtifactIconButton
            label={t('artifactPreview.nextMatch', 'Next match')}
            disabled={!matchCount}
            onClick={() => onStep(1)}
          >
            <ChevronDown />
          </ArtifactIconButton>
        </div>
      )}
      <ArtifactIconButton label={t('artifactPreview.expandAll', 'Expand all')} onClick={onExpand}>
        <ChevronsUpDown />
      </ArtifactIconButton>
      <ArtifactIconButton
        label={t('artifactPreview.collapseAll', 'Collapse all')}
        onClick={onCollapse}
      >
        <ChevronsDownUp />
      </ArtifactIconButton>
      <span
        aria-live="polite"
        className="ml-auto min-w-0 truncate text-[11px] text-muted-foreground tabular-nums"
      >
        {searching ? (
          matchIndex >= 0 && !filter ? (
            `${matchIndex + 1} / ${matchCount}`
          ) : (
            t('artifactPreview.matchesCount', '{{count}} matches', { count: matchCount })
          )
        ) : (
          <span className="hidden @min-[420px]:inline">
            {t('artifactPreview.nodeCount', '{{count}} nodes', { count: nodeCount })}
          </span>
        )}
      </span>
    </div>
  )
}
