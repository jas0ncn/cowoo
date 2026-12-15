import type { SkillCatalogEntry, SkillDocument } from '@cowoo/shared'
import { Check, MoreHorizontal, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileMarkdown } from '@/components/files/FileMarkdown'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { daemonFetch } from '@/lib/daemon-client'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

interface SkillDetailDialogProps {
  readonly skill: SkillCatalogEntry | null
  readonly projectId: string | null
  readonly toggling: boolean
  onToggle(path: string, enabled: boolean): void
  onClose(): void
}

function useRevealLabel() {
  const { t } = useTranslation()
  const platform = window.cowooDesktop?.platform
  if (platform === 'win32') return t('settings.skillsRevealWindows', 'Show in File Explorer')
  if (platform === 'darwin') return t('settings.skillsRevealMac', 'Reveal in Finder')
  return t('settings.skillsRevealLinux', 'Show in File Manager')
}

export function SkillDetailDialog({
  skill,
  projectId,
  toggling,
  onToggle,
  onClose
}: SkillDetailDialogProps) {
  const { t } = useTranslation()
  const revealLabel = useRevealLabel()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const fallbackProjectId = useWorkspaceStore((s) => s.activeProjectId ?? s.projects[0]?.id ?? null)
  const [docState, setDocState] = useState<{
    doc: SkillDocument | null
    loading: boolean
    error: string | null
  }>({ doc: null, loading: false, error: null })
  const [menuOpen, setMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const { doc, loading, error } = docState

  const targetProjectId = projectId ?? fallbackProjectId

  useEffect(() => {
    if (!skill || !daemon) {
      setDocState({ doc: null, loading: false, error: null })
      return
    }
    const abort = new AbortController()
    setDocState({ doc: null, loading: true, error: null })
    const params = new URLSearchParams({ path: skill.path, scope: skill.scope })
    void daemonFetch<SkillDocument>(daemon, `/api/settings/skills/content?${params}`, {
      signal: abort.signal
    })
      .then((res) => {
        if (!abort.signal.aborted) {
          setDocState({ doc: res, loading: false, error: null })
        }
      })
      .catch((err) => {
        if (abort.signal.aborted) return
        setDocState({
          doc: null,
          loading: false,
          error: err instanceof Error ? err.message : t('files.unavailable', 'Unavailable')
        })
      })
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid re-fetching when i18n t ref updates
  }, [daemon, skill])

  function handleOpenInSidebar() {
    if (!skill || !targetProjectId) return
    const shell = useUiShellStore.getState()
    const workspace = useWorkspaceStore.getState()
    useExternalSessionsStore.getState().closeExternalSession(workspace.daemon)
    if (workspace.activeProjectId !== targetProjectId)
      useWorkspaceStore.setState({
        activeProjectId: targetProjectId,
        activeThreadId: null,
        pendingDirectAgentId: null
      })
    shell.openTool({
      kind: 'file',
      projectId: targetProjectId,
      threadId: useWorkspaceStore.getState().activeThreadId,
      workspacePath: null,
      path: skill.path,
      pinned: true
    })
    setMenuOpen(false)
    onClose()
    shell.closeSettings()
  }

  function handleReveal() {
    if (!skill) return
    setMenuOpen(false)
    void window.cowooDesktop?.revealInFileManager?.(skill.path)
  }

  async function handleCopyMarkdown() {
    if (!doc) return
    await navigator.clipboard.writeText(doc.content).catch(() => undefined)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Dialog
      open={Boolean(skill)}
      onOpenChange={(open) => {
        if (!open) {
          setMenuOpen(false)
          onClose()
        }
      }}
    >
      <DialogContent
        showClose={false}
        className="flex h-[min(42rem,calc(100dvh-3rem))] w-[min(48rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden p-0"
      >
        {skill && (
          <>
            <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
              <div className="min-w-0">
                <DialogTitle className="truncate text-lg font-semibold">{skill.name}</DialogTitle>
                <DialogDescription className="mt-1 truncate font-mono text-xs">
                  {skill.path}
                </DialogDescription>
              </div>
              <div className="flex shrink-0 items-center gap-3.5">
                <Switch
                  aria-label={t('settings.skillsToggle', 'Toggle skill')}
                  checked={skill.enabled ?? true}
                  disabled={toggling}
                  onCheckedChange={(checked) => onToggle(skill.path, checked)}
                />
                <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('settings.skillsMoreActions', 'More actions')}
                      className={`rounded-full ${menuOpen ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    sideOffset={6}
                    role="menu"
                    className="w-auto min-w-[11.5rem] rounded-2xl p-1.5 shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!targetProjectId}
                      onClick={handleOpenInSidebar}
                      className="flex w-full items-center rounded-xl px-3 py-2 text-left text-sm transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {t('settings.skillsOpen', 'Open')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleReveal}
                      className="flex w-full items-center rounded-xl px-3 py-2 text-left text-sm transition hover:bg-accent"
                    >
                      {revealLabel}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!doc}
                      onClick={() => void handleCopyMarkdown()}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <span>
                        {copied
                          ? t('settings.skillsCopied', 'Copied')
                          : t('settings.skillsCopyMarkdown', 'Copy Markdown')}
                      </span>
                      {copied && <Check className="size-3.5 text-brand-text" />}
                    </button>
                  </PopoverContent>
                </Popover>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('common.close', 'Close')}
                  onClick={onClose}
                  className="rounded-full text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                </Button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {loading && (
                <p className="px-4 py-6 text-sm text-muted-foreground">
                  {t('files.loading', 'Loading…')}
                </p>
              )}
              {error && <p className="px-4 py-6 text-sm text-destructive">{error}</p>}
              {doc && (
                <FileMarkdown
                  text={doc.content}
                  path={skill.path}
                  projectId={targetProjectId ?? ''}
                  threadId={null}
                />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
