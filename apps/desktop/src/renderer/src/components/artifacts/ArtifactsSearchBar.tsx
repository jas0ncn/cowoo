import type { Agent, ArtifactAuthorKind, ArtifactMemberGroup } from '@cowoo/shared'
import { X } from 'lucide-react'
import { useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { ArtifactActorBadge } from './ArtifactActorBadge'
import type { ArtifactActorLabel } from './artifact-labels'

function resolveMemberChip(
  memberKey: string,
  memberGroups: readonly ArtifactMemberGroup[],
  agents: readonly Agent[],
  actorLabel: ArtifactActorLabel
): { kind: ArtifactAuthorKind; agent?: Agent; label: string } {
  const matched = memberGroups.find((group) => group.memberKey === memberKey)
  if (matched) {
    const agent =
      matched.authorKind === 'agent' && matched.agentId
        ? agents.find(({ id }) => id === matched.agentId)
        : undefined
    return {
      kind: matched.authorKind,
      agent,
      label: actorLabel(matched.authorKind, matched.agentId)
    }
  }
  if (memberKey === 'human' || memberKey === 'local') {
    return { kind: memberKey, agent: undefined, label: actorLabel(memberKey, null) }
  }
  const agentId = memberKey.startsWith('agent:') ? memberKey.slice(6) : null
  const agent = agentId ? agents.find(({ id }) => id === agentId) : undefined
  return { kind: 'agent' as const, agent, label: actorLabel('agent', agentId) }
}

export function ArtifactsSearchBar({
  query,
  selectedActorKeys,
  memberGroups,
  agents,
  actorLabel,
  showSuggestions,
  onQuery,
  onToggleActor,
  onClearAll
}: {
  query: string
  selectedActorKeys: readonly string[]
  memberGroups: readonly ArtifactMemberGroup[]
  agents: readonly Agent[]
  actorLabel: ArtifactActorLabel
  showSuggestions: boolean
  onQuery(value: string): void
  onToggleActor(memberKey: string): void
  onClearAll(): void
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const selectedSet = new Set(selectedActorKeys)
  const hasFilter = Boolean(query) || selectedActorKeys.length > 0

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace' && query === '' && selectedActorKeys.length > 0) {
      event.preventDefault()
      onToggleActor(selectedActorKeys[selectedActorKeys.length - 1]!)
    }
  }

  return (
    <div className="space-y-1.5" data-artifacts-search-bar>
      <div
        className="flex min-h-7 flex-wrap items-center gap-1 rounded-md border border-input bg-muted/40 px-1.5 py-0.5 transition-colors focus-within:border-brand-text focus-within:bg-background"
        onClick={() => inputRef.current?.focus()}
      >
        {selectedActorKeys.map((memberKey) => {
          const info = resolveMemberChip(memberKey, memberGroups, agents, actorLabel)
          return (
            <span
              key={memberKey}
              data-artifact-actor-chip={memberKey}
              className="inline-flex h-5 items-center gap-1 rounded border border-brand-text/35 bg-brand-soft pr-0.5 pl-1 text-[10px] font-medium text-brand-text"
            >
              <ArtifactActorBadge kind={info.kind} agent={info.agent} size="xs" />
              <span className="max-w-24 truncate">@{info.label}</span>
              <button
                type="button"
                aria-label={t('artifacts.removeFilter')}
                className="inline-flex size-3.5 items-center justify-center rounded-sm opacity-75 hover:bg-brand-text/15 hover:opacity-100"
                onClick={(event) => {
                  event.stopPropagation()
                  onToggleActor(memberKey)
                  inputRef.current?.focus()
                }}
              >
                <X className="size-2.5" />
              </button>
            </span>
          )
        })}

        <input
          ref={inputRef}
          autoFocus={showSuggestions}
          value={query}
          placeholder={t(
            selectedActorKeys.length > 0
              ? 'artifacts.searchFilenamePlaceholder'
              : 'artifacts.searchPlaceholder'
          )}
          aria-label={t('artifacts.search')}
          className="h-5 min-w-16 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={handleKeyDown}
        />

        {hasFilter && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-5 shrink-0"
            aria-label={t('artifacts.clearSearch')}
            onClick={(event) => {
              event.stopPropagation()
              onClearAll()
              inputRef.current?.focus()
            }}
          >
            <X className="size-3" />
          </Button>
        )}
      </div>

      {showSuggestions && memberGroups.length > 0 && (
        <div
          data-artifacts-member-suggestions
          className="space-y-1 rounded-md border border-border bg-popover/95 p-1.5 shadow-sm"
        >
          <p className="px-0.5 text-[10px] font-medium text-muted-foreground">
            {t('artifacts.filterByMember')}
          </p>
          <div className="flex flex-wrap gap-1">
            {memberGroups.map((group) => {
              const selected = selectedSet.has(group.memberKey)
              const agent =
                group.authorKind === 'agent' && group.agentId
                  ? agents.find(({ id }) => id === group.agentId)
                  : undefined
              const name = actorLabel(group.authorKind, group.agentId)
              return (
                <button
                  key={group.memberKey}
                  type="button"
                  data-artifact-member-suggest={group.memberKey}
                  aria-pressed={selected}
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded-full border pr-2 pl-1 text-[11px] transition-colors',
                    selected
                      ? 'border-brand-text/45 bg-brand-soft font-medium text-brand-text'
                      : 'border-border bg-muted/60 text-foreground hover:border-brand-text/40 hover:bg-brand-soft/60'
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onToggleActor(group.memberKey)
                    inputRef.current?.focus()
                  }}
                >
                  <ArtifactActorBadge kind={group.authorKind} agent={agent} size="sm" />
                  <span className="max-w-28 truncate">{name}</span>
                  <span className="font-mono text-[10px] opacity-70 tabular-nums">
                    · {group.artifacts.length}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
