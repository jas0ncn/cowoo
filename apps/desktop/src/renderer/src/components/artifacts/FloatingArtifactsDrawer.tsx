import { ArtifactsEmptyState } from './ArtifactsEmptyState'
import { filterArtifactTimeline } from './artifact-timeline-filter'
import { ArtifactsDrawerResizeHandle } from './ArtifactsDrawerResizeHandle'
import type { ArtifactCategory, ThreadArtifact } from '@cowoo/shared'
import { Layers3 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { WorkspaceCountBadge } from '@/components/ui/workspace-count-badge'
import {
  dismissArtifact,
  fetchArtifacts,
  useThreadArtifactsStore
} from '@/state/thread-artifacts-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { addArtifactReferences } from './artifact-composer-dispatch'
import { openArtifactPreview } from './artifact-preview-tab'
import { ArtifactsDrawerHeader } from './ArtifactsDrawerHeader'
import { ArtifactsMultiSelectDock } from './ArtifactsMultiSelectDock'
import { ArtifactsTimelineList } from './ArtifactsTimelineList'
import {
  useArtifactsDrawerDismissal,
  useArtifactsDrawerLayout
} from './use-artifacts-drawer-layout'
import { useArtifactsSelection } from './use-artifacts-selection'
import { useArtifactThreadContext, type ArtifactActorLabel } from './artifact-labels'

export const ARTIFACTS_DRAWER_ID = 'workspace-artifacts-drawer'

export function FloatingArtifactsDrawer({
  projectId,
  threadId,
  activePath,
  open,
  pendingDirect
}: {
  projectId: string | null
  threadId: string | null
  activePath?: string | null
  open: boolean
  pendingDirect: boolean
}) {
  const { t } = useTranslation()
  const snapshot = useThreadArtifactsStore((s) => (threadId ? s[threadId] : undefined))
  const { agents, archived } = useArtifactThreadContext(projectId, threadId)
  const setDrawer = useUiShellStore((s) => s.setSidebarDrawer)
  const [category, setCategory] = useState<ArtifactCategory | null>(null)
  const [member, setMember] = useState('')
  const [query, setQuery] = useState('')
  const [actionError, setActionError] = useState(false)
  const selection = useArtifactsSelection()
  const layout = useArtifactsDrawerLayout(open)
  const trigger = useRef<HTMLButtonElement>(null)
  const { data } = snapshot ?? {}
  const badge = pendingDirect ? 0 : (snapshot?.badge ?? 0)
  const turns = useMemo(
    () => filterArtifactTimeline(data?.turns ?? [], category, member, query),
    [data, category, member, query]
  )
  const available = turns.flatMap(({ artifacts }) =>
    artifacts.filter(({ status }) => status !== 'deleted')
  )
  const selected = available.filter(({ id }) => selection.selected.has(id))

  useEffect(() => {
    if (open && threadId) void fetchArtifacts(threadId)
  }, [open, threadId])
  useArtifactsDrawerDismissal(open, layout.pinned, layout.drawer, trigger, ARTIFACTS_DRAWER_ID)

  const actorLabel: ArtifactActorLabel = (kind, id) =>
    agents.find((agent) => agent.id === id)?.name ??
    t(kind === 'agent' ? 'agent.genericName' : `artifactActor.${kind}`)

  function reference(items: readonly ThreadArtifact[], ask: boolean) {
    if (projectId && threadId && !archived) {
      addArtifactReferences(
        projectId,
        threadId,
        items.map(({ logicalPath }) => logicalPath),
        ask
      )
      if (ask && !layout.pinned) setDrawer(null)
    }
  }

  const button = (
    <Button
      ref={trigger}
      size={badge > 0 ? 'xs' : 'icon-sm'}
      variant="ghost"
      disabled={!threadId || pendingDirect}
      title={t('artifacts.title')}
      aria-label={t('artifacts.title')}
      aria-controls={ARTIFACTS_DRAWER_ID}
      aria-expanded={open}
      data-active={open}
      className="titlebar-no-drag gap-1 data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
      onClick={() => setDrawer(open ? null : 'artifacts')}
    >
      <Layers3 className="size-3.5" />
      <WorkspaceCountBadge count={badge} />
    </Button>
  )

  return (
    <>
      {pendingDirect ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>{button}</span>
          </TooltipTrigger>
          <TooltipContent>{t('artifacts.pendingDirect')}</TooltipContent>
        </Tooltip>
      ) : (
        button
      )}
      {open && threadId && (
        <nav
          id={ARTIFACTS_DRAWER_ID}
          ref={layout.drawer}
          aria-label={t('artifacts.title')}
          className="workspace-artifacts-drawer titlebar-no-drag absolute top-10 bottom-2 left-2 z-30 flex flex-col rounded-lg border border-border bg-background shadow-floating"
          data-open={open}
          data-pinned={layout.pinned}
        >
          <ArtifactsDrawerHeader
            data={data}
            visibleCount={available.length}
            category={category}
            member={member}
            query={query}
            selecting={selection.mode}
            archived={archived}
            canPin={layout.canPin}
            pinned={layout.pinned}
            actorLabel={actorLabel}
            onCategory={setCategory}
            onMember={setMember}
            onQuery={setQuery}
            onSelect={() => (selection.mode ? selection.clear() : selection.start())}
            onPin={layout.togglePin}
            onRefresh={() => {
              setActionError(false)
              void fetchArtifacts(threadId, true)
            }}
          />
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-2 pl-3">
            {(snapshot?.error || actionError) && (
              <p role="status" className="mb-2 text-xs text-destructive">
                {t('artifacts.requestFailed')}
              </p>
            )}
            {data?.truncated && (
              <p role="status" className="mb-2 text-xs text-muted-foreground">
                {t('artifacts.truncated')}
              </p>
            )}
            {turns.length === 0 && (
              <ArtifactsEmptyState
                data={data}
                filtered={Boolean(query || category || member)}
                error={snapshot?.error}
              />
            )}
            <ArtifactsTimelineList
              turns={turns}
              agents={agents}
              threadId={threadId}
              activePath={activePath}
              archived={archived}
              selecting={selection.mode && !archived}
              selected={selection.selected}
              actorLabel={actorLabel}
              onReference={reference}
              onDismiss={({ id }) =>
                void dismissArtifact(threadId, id).catch(() => setActionError(true))
              }
              onOpen={(artifact, event, pin) => {
                if (
                  !archived &&
                  !pin &&
                  selection.pick(
                    artifact.id,
                    available.map(({ id }) => id),
                    event
                  )
                )
                  return
                openArtifactPreview(artifact, pin)
                if (pin && !layout.pinned) setDrawer(null)
              }}
            />
            {!!data?.hiddenNonDeliverableCount && (
              <Button
                variant="ghost"
                size="xs"
                className="mt-1 h-auto w-full justify-start whitespace-normal"
                onClick={() => setDrawer('files')}
              >
                {t('artifacts.hidden', { count: data.hiddenNonDeliverableCount })}
              </Button>
            )}
          </div>
          {!archived && (
            <ArtifactsMultiSelectDock
              mode={selection.mode}
              selected={selected.length}
              count={available.length}
              onSelect={selection.start}
              onClear={selection.clear}
              onReference={(ask) => {
                reference(selected, ask)
                selection.clear()
              }}
            />
          )}
          <ArtifactsDrawerResizeHandle
            width={layout.width}
            resize={layout.resize}
            label={t('artifacts.resize')}
          />
        </nav>
      )}
    </>
  )
}
