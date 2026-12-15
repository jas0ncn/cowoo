import { ARTIFACTS_DRAWER_ID } from '@/components/artifacts/FloatingArtifactsDrawer'
import { useHasGitWorkspace, useThreadArtifactsStore } from '@/state/thread-artifacts-store'
import { normalizeBrowserUrl } from '@cowoo/shared'
import { ArrowRight, FileDiff, FolderTree, Globe, Layers3, UserRoundPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FLOATING_FILE_TREE_ID } from '@/components/files/FloatingFileTree'
import { FLOATING_CHANGES_ID } from '@/components/git-review/FloatingGitChanges'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useGitReviewStore } from '@/state/git-review-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { DirectChatThreadsSection } from './DirectChatThreadsSection'
import { WorkspaceAgentsSection } from './WorkspaceAgentsSection'

interface WorkspaceToolsHomeProps {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly directAgentId: string | null
  readonly artifactsPending: boolean
  readonly fileTreeOpen: boolean
  readonly changesOpen: boolean
  onOpenFiles(button: HTMLButtonElement): void
  onOpenChanges(button: HTMLButtonElement): void
}

export function WorkspaceToolsHome({
  projectId,
  threadId,
  directAgentId,
  artifactsPending,
  fileTreeOpen,
  changesOpen,
  onOpenFiles,
  onOpenChanges
}: WorkspaceToolsHomeProps) {
  const { t } = useTranslation()
  const hasEmbeddedBrowser = Boolean(window.cowooDesktop?.browser)
  const isDirectChat = Boolean(projectId && directAgentId)
  const isPendingDirect = Boolean(projectId && !threadId && directAgentId)
  const changesCount = useGitReviewStore((s) =>
    threadId ? (s.statusByThread[threadId]?.totalFiles ?? 0) : 0
  )
  const hasGit = useHasGitWorkspace(projectId, threadId)
  const artifacts = useThreadArtifactsStore((s) => (threadId ? s[threadId]?.badge : undefined))
  const { openBrowserTab, openCreateAgent, setSidebarDrawer } = useUiShellStore.getState()
  const [urlInput, setUrlInput] = useState('')
  const [urlError, setUrlError] = useState(false)
  const actionClass =
    'h-20 min-w-0 flex-col items-start justify-between rounded-xl bg-muted/65 p-3 text-left text-xs leading-tight font-medium whitespace-normal hover:bg-accent'

  function handleOpenUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizeBrowserUrl(urlInput)
    if (!normalized) {
      setUrlError(true)
      return
    }
    setUrlError(false)
    setUrlInput('')
    openBrowserTab(normalized)
  }

  const changesButton = (
    <Button
      className={actionClass}
      variant="ghost"
      disabled={!threadId || !projectId}
      aria-controls={FLOATING_CHANGES_ID}
      aria-expanded={Boolean(threadId && projectId) && changesOpen}
      onClick={(event) => onOpenChanges(event.currentTarget)}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <FileDiff />
        {isDirectChat && !isPendingDirect && changesCount > 0 && (
          <span className="rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] leading-none font-semibold tabular-nums text-brand-text">
            {changesCount}
          </span>
        )}
      </span>
      <span>{t('diff.title', 'Git Changes')}</span>
    </Button>
  )

  const artifactsButton = (
    <Button
      className={cn(actionClass, artifactsPending && 'w-full')}
      variant="ghost"
      disabled={!threadId || artifactsPending}
      aria-controls={ARTIFACTS_DRAWER_ID}
      onClick={() => setSidebarDrawer('artifacts')}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <Layers3 />
        {!!artifacts && (
          <span className="rounded-full bg-brand-soft px-1.5 text-[10px] font-semibold text-brand-text">
            {artifacts}
          </span>
        )}
      </span>
      {t('artifacts.title')}
    </Button>
  )
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-5 pt-8">
      {hasEmbeddedBrowser && (
        <form onSubmit={handleOpenUrl} className="space-y-1.5">
          <div className="flex h-9 items-center gap-2 rounded-full border border-border bg-muted/45 px-3 transition focus-within:border-ring focus-within:bg-background focus-within:ring-1 focus-within:ring-ring/30">
            <Globe className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={urlInput}
              placeholder={t(
                'browser.homeAddressPlaceholder',
                'Open a URL (https:// or localhost)'
              )}
              aria-label={t('browser.homeAddressPlaceholder', 'Open a URL (https:// or localhost)')}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
              onChange={(event) => {
                setUrlInput(event.target.value)
                if (urlError) setUrlError(false)
              }}
            />
            <Button
              type="submit"
              variant="ghost"
              size="icon-xs"
              disabled={!urlInput.trim()}
              aria-label={t('browser.openUrl', 'Open URL')}
              className="shrink-0 rounded-full"
            >
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
          {urlError && (
            <p className="px-3 text-[11px] text-destructive">
              {t('browser.invalidUrl', 'Enter a valid http:// or https:// address.')}
            </p>
          )}
        </form>
      )}
      <div
        className={cn(
          'grid gap-2',
          hasGit && !isDirectChat
            ? 'grid-cols-2'
            : isDirectChat && !hasGit
              ? 'grid-cols-2'
              : 'grid-cols-3'
        )}
      >
        {artifactsPending ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex min-w-0">{artifactsButton}</span>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('artifacts.pendingDirect')}</TooltipContent>
          </Tooltip>
        ) : (
          threadId && artifactsButton
        )}
        {hasGit && changesButton}
        <Button
          className={actionClass}
          variant="ghost"
          disabled={!projectId}
          aria-controls={FLOATING_FILE_TREE_ID}
          aria-expanded={Boolean(projectId) && fileTreeOpen}
          onClick={(event) => onOpenFiles(event.currentTarget)}
        >
          <FolderTree />
          {t('files.homeEntry', 'Files')}
        </Button>
        {!isDirectChat && (
          <Button
            className={actionClass}
            variant="ghost"
            disabled={!projectId}
            onClick={() => projectId && openCreateAgent(projectId)}
          >
            <UserRoundPlus />
            {t('sidebar.addAgent')}
          </Button>
        )}
      </div>
      {isDirectChat && projectId && directAgentId ? (
        <DirectChatThreadsSection projectId={projectId} directAgentId={directAgentId} />
      ) : (
        <WorkspaceAgentsSection projectId={projectId} />
      )}
    </div>
  )
}
