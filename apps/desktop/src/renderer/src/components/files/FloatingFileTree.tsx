import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import { useWorkspaceDrawerWidth } from '@/components/ui/workspace-drawer-layout'
import { WorkspaceDrawerResizeHandle } from '@/components/ui/workspace-drawer-resize-handle'
import { FolderTree, Pin, PinOff } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FILE_TREE_CONTEXT_MENU_SLOT } from './FileTreeRowContextMenu'
import { WorkspaceFileTree } from './WorkspaceFileTree'

export const FLOATING_FILE_TREE_ID = 'floating-file-tree'
export const FILE_TREE_PINNED_KEY = 'cowoo.fileTree.pinned'

interface FloatingFileTreeProps {
  projectId: string | null
  threadId: string | null
  file?: WorkspaceFileTab
  open: boolean | null
  onOpenChange(open: boolean): void
  opener: RefObject<HTMLButtonElement | null>
}

export function FloatingFileTree({
  projectId,
  threadId,
  file,
  open,
  onOpenChange,
  opener
}: FloatingFileTreeProps) {
  const { t } = useTranslation()
  const [pinned, setPinned] = useState(() => localStorage.getItem(FILE_TREE_PINNED_KEY) === 'true')
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [visited, setVisited] = useState(false)
  const visible = !!projectId && open === true
  const { canPin, effectivePinned, effectiveWidth, resize } = useWorkspaceDrawerWidth(
    visible,
    container,
    pinned
  )
  useEffect(() => {
    if (visible) setVisited(true)
  }, [visible])
  useEffect(() => {
    if (!visible || effectivePinned) return
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (
        container.current?.contains(target) ||
        target.closest(`[aria-controls="${FLOATING_FILE_TREE_ID}"]`) ||
        target.closest(`[data-slot="${FILE_TREE_CONTEXT_MENU_SLOT}"]`)
      )
        return
      onOpenChange(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (
        canDismissOnEscape(event) &&
        !document.querySelector(`[data-slot="${FILE_TREE_CONTEXT_MENU_SLOT}"]`)
      ) {
        event.preventDefault()
        onOpenChange(false)
        const returnTarget = opener.current
        if (returnTarget?.getClientRects().length) returnTarget.focus()
        else trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [visible, effectivePinned, onOpenChange, opener])
  function togglePin() {
    if (!canPin && !pinned) return
    const next = !pinned
    setPinned(next)
    localStorage.setItem(FILE_TREE_PINNED_KEY, String(next))
  }
  const pinLabel =
    !canPin && !effectivePinned
      ? t('diff.pinNeedsWider', 'Widen sidebar to pin')
      : t(effectivePinned ? 'files.unpin' : 'files.pin')
  return (
    <div ref={container} className="titlebar-no-drag flex shrink-0 items-center">
      <Button
        disabled={!projectId}
        ref={trigger}
        size="icon"
        variant="ghost"
        title={t('files.tree')}
        aria-label={t('files.tree')}
        aria-expanded={visible}
        aria-controls={FLOATING_FILE_TREE_ID}
        data-active={visible}
        className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
        onClick={(event) => {
          opener.current = event.currentTarget
          onOpenChange(!visible)
        }}
      >
        <FolderTree className="size-3.5" />
      </Button>
      {(visible || visited) && projectId && (
        <nav
          id={FLOATING_FILE_TREE_ID}
          inert={!visible}
          aria-hidden={!visible}
          data-pinned={effectivePinned}
          data-open={visible}
          aria-label={t('files.tree')}
          className="workspace-file-drawer titlebar-no-drag absolute top-10 bottom-2 left-2 z-30 flex flex-col rounded-lg border border-border bg-background shadow-floating"
        >
          <div className="shrink-0 border-b border-border">
            <div className="flex h-9 items-center justify-between gap-2 px-2.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-foreground">
                  {t('files.tree')}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={!canPin && !effectivePinned}
                  data-active={effectivePinned}
                  className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
                  title={pinLabel}
                  aria-label={pinLabel}
                  aria-pressed={effectivePinned}
                  onClick={togglePin}
                >
                  {effectivePinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </Button>
              </div>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-2 py-1.5">
            <WorkspaceFileTree
              expandRoot
              key={`${projectId}/${threadId}`}
              projectId={projectId}
              threadId={threadId}
              selected={
                file?.projectId === projectId && file.threadId === threadId
                  ? (file.workspacePath ?? undefined)
                  : undefined
              }
            />
          </div>
          <WorkspaceDrawerResizeHandle
            width={effectiveWidth}
            resize={resize}
            label={t('files.resizeTree')}
          />
        </nav>
      )}
    </div>
  )
}
