import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { ArrowUpRight, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { commentLocation, type MarkdownComment } from '@/state/markdown-comments'

export function MarkdownCommentChips({
  comments,
  submitting,
  onRemove,
  workspace
}: {
  workspace?: { projectId: string; threadId: string }
  comments: readonly MarkdownComment[]
  submitting?: boolean
  onRemove?(item: MarkdownComment): void
}) {
  const { t } = useTranslation()
  const [openId, setOpenId] = useState<string | null>(null)
  if (!comments.length) {
    return null
  }
  return (
    <div className="mb-2 flex max-h-24 flex-wrap gap-1 overflow-auto">
      {comments.map((item, index) => (
        <div
          key={item.id}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-brand/35 bg-brand-soft px-2 py-1 text-xs text-brand-text"
        >
          <Popover
            open={openId === item.id}
            onOpenChange={(open) => setOpenId(open ? item.id : null)}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`Comment${index + 1} · ${commentLocation(item)}`}
                className="rounded-sm font-medium hover:underline"
              >
                Comment{index + 1}
              </button>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="start"
              className="w-80 max-w-[calc(100vw-1rem)] space-y-2.5 p-3 text-sm"
            >
              <button
                type="button"
                className="group block w-full rounded-md bg-muted/60 p-2 text-left hover:bg-accent"
                onClick={() => {
                  const { activeProjectId, activeThreadId } = useWorkspaceStore.getState()
                  const origin =
                    item.origin ??
                    (workspace && { ...workspace, path: item.path }) ??
                    (activeProjectId && {
                      projectId: activeProjectId,
                      threadId: activeThreadId,
                      path: item.path
                    })
                  if (!origin) return
                  setOpenId(null)
                  useUiShellStore.getState().openTool({
                    kind: 'file',
                    ...origin,
                    line: item.start,
                    commentAnchor: item.anchor,
                    commentQuote: item.quote
                  })
                }}
              >
                <span className="flex items-center gap-1 text-xs text-brand-text">
                  <span title={commentLocation(item)} className="truncate">
                    {commentLocation(item).split(/[\\/]/).pop()}
                  </span>
                  <ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
                </span>
                <span className="mt-1 block max-h-32 overflow-auto whitespace-pre-wrap break-words text-muted-foreground">
                  {item.quote}
                </span>
              </button>
              <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words px-1">
                {item.comment}
              </p>
            </PopoverContent>
          </Popover>
          {onRemove && (
            <button
              type="button"
              disabled={submitting}
              aria-label={`${t('common.remove')} ${item.comment}`}
              onClick={() => onRemove(item)}
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
