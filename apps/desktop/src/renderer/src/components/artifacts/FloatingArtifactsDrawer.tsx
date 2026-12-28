import type { ArtifactRevisionMatchTarget, ThreadArtifact } from '@cowoo/shared'
import { Layers3 } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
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
import { useArtifactThreadContext, type ArtifactActorLabel } from './artifact-labels'
import { openArtifactPreview } from './artifact-preview-tab'
import { ArtifactsDrawerBody } from './ArtifactsDrawerBody'
import { ArtifactsDrawerResizeHandle } from './ArtifactsDrawerResizeHandle'
import { ArtifactsMultiSelectDock } from './ArtifactsMultiSelectDock'
import {
  useArtifactsDrawerDismissal,
  useArtifactsDrawerLayout
} from './use-artifacts-drawer-layout'
import { useArtifactsSelection } from './use-artifacts-selection'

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
  const [query, setQuery] = useState('')
  const [selectedActorKeys, setSelectedActorKeys] = useState<string[]>([])
  const [actionError, setActionError] = useState(false)
  const selection = useArtifactsSelection()
  const layout = useArtifactsDrawerLayout(open)
  const trigger = useRef<HTMLButtonElement>(null)
  const { data } = snapshot ?? {}
  const badge = pendingDirect ? 0 : (snapshot?.badge ?? 0)
  const available = (data?.artifacts ?? []).filter(({ status }) => status !== 'deleted')
  const selected = available.filter(({ id }) => selection.selected.has(id))

  useEffect(() => {
    if (open && threadId) void fetchArtifacts(threadId)
  }, [open, threadId])
  useArtifactsDrawerDismissal(open, layout.pinned, layout.drawer, trigger, ARTIFACTS_DRAWER_ID)

  function handleToggleActor(memberKey: string) {
    setSelectedActorKeys((current) =>
      current.includes(memberKey)
        ? current.filter((key) => key !== memberKey)
        : [...current, memberKey]
    )
  }

  function handleClearSearch() {
    setQuery('')
    setSelectedActorKeys([])
  }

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

  function handleOpen(
    artifact: ThreadArtifact,
    event: MouseEvent,
    pin: boolean,
    revisionTarget?: ArtifactRevisionMatchTarget | null
  ) {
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
    openArtifactPreview(artifact, pin, { revisionTarget: revisionTarget ?? null })
    if (pin && !layout.pinned) setDrawer(null)
  }

  const sharedProps = {
    data,
    agents,
    threadId: threadId ?? '',
    activePath,
    archived,
    selecting: selection.mode && !archived,
    selected: selection.selected,
    query,
    selectedActorKeys,
    canPin: layout.canPin,
    pinned: layout.pinned,
    actorLabel,
    onQuery: setQuery,
    onToggleActor: handleToggleActor,
    onClearSearch: handleClearSearch,
    onPin: layout.togglePin,
    onReference: reference,
    onOpen: handleOpen,
    onDismiss: ({ id }: ThreadArtifact) =>
      void dismissArtifact(threadId!, id).catch(() => setActionError(true))
  }

  const button = (
    <Button
      ref={trigger}
      size="icon"
      variant="ghost"
      disabled={!threadId || pendingDirect}
      title={t('artifacts.title')}
      aria-label={t('artifacts.title')}
      aria-controls={ARTIFACTS_DRAWER_ID}
      aria-expanded={open}
      data-active={open}
      className="titlebar-no-drag group relative data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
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
          {(snapshot?.error || actionError) && (
            <p
              role="status"
              className="border-b border-border px-2.5 py-1.5 text-xs text-destructive"
            >
              {t('artifacts.requestFailed')}
            </p>
          )}
          <ArtifactsDrawerBody {...sharedProps} />
          {!archived && (
            <ArtifactsMultiSelectDock
              selected={selected.length}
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
