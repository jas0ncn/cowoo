import { MessageSquare } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SelectionActionButton,
  positionSelectionPanel
} from '@/components/ui/SelectionActionButton'
import { Textarea } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { captureMarkdownQuote, selectionSourceLines } from './markdown-quote-anchor'
import { useMarkdownCommentUnderlines } from './use-markdown-comment-underlines'
import {
  addMarkdownComment,
  updateMarkdownComment,
  type MarkdownComment
} from '@/state/markdown-comments'

export function MarkdownSelectionComment({
  origin,
  root,
  draftKey,
  path
}: {
  origin: NonNullable<MarkdownComment['origin']>
  root: RefObject<HTMLDivElement | null>
  draftKey: string
  path: string
}) {
  const { t } = useTranslation()
  const markers = useMarkdownCommentUnderlines(root, draftKey, origin, path)
  const [selection, setSelection] = useState<{
    id?: string
    range: Range
    quote: string
    start: number
    end: number
  } | null>(null)
  const [comment, setComment] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const editing = comment !== null
  useEffect(() => {
    if (editing) {
      input.current?.focus({ preventScroll: true })
      return
    }
    function update() {
      const article = root.current?.querySelector('article')
      const current = window.getSelection()
      if (!article || !current?.rangeCount || current.isCollapsed) {
        setSelection(null)
        return
      }
      const range = current.getRangeAt(0)
      const quote = current.toString()
      if (!article.contains(range.commonAncestorContainer) || !quote.trim()) {
        setSelection(null)
        return
      }
      const { start, end } = selectionSourceLines(range)
      if (!start || !end) {
        setSelection(null)
        return
      }
      setSelection({ range: range.cloneRange(), quote, start, end })
    }
    update()
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  }, [root, editing])
  useLayoutEffect(() => {
    const host = root.current
    const box = panel.current
    const viewport = host?.parentElement
    if (!host || !box || !selection || !viewport) {
      return
    }
    const { range } = selection
    const stopPositioning = positionSelectionPanel(host, viewport, box, range, editing ? 12 : 4)
    if (editing) {
      CSS.highlights.set('markdown-comment-selection', new Highlight(range))
    }
    return () => {
      stopPositioning()
      if (editing) {
        CSS.highlights.delete('markdown-comment-selection')
      }
    }
  }, [root, selection, editing])
  function close() {
    setSelection(null)
    setComment(null)
    window.getSelection()?.removeAllRanges()
    root.current?.focus({ preventScroll: true })
  }
  return (
    <>
      {markers.map(({ item, number, range, top, left }) => (
        <Button
          key={item.id}
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`Comment${number}`}
          title={`Comment${number} · ${item.comment}`}
          style={{ top, left }}
          className="absolute z-[1] h-6 w-8 rounded-[8px] border-0 bg-amber-100 text-amber-800 shadow-sm hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:hover:bg-amber-900"
          onClick={() => {
            setSelection({ ...item, range })
            setComment(item.comment)
            input.current?.focus({ preventScroll: true })
          }}
        >
          <MessageSquare className="size-3.5" />
        </Button>
      ))}
      {selection && (
        <div
          ref={panel}
          className={
            editing
              ? 'absolute z-10 w-96 max-w-[calc(100%-24px)] rounded-xl border border-border bg-popover text-popover-foreground shadow-sm'
              : 'absolute z-10 flex'
          }
        >
          {comment === null ? (
            <SelectionActionButton
              icon={MessageSquare}
              label={t('files.selectionComment')}
              onClick={() => setComment('')}
            />
          ) : (
            <form
              className="flex flex-col gap-1 p-2"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  close()
                }
              }}
              onSubmit={(event) => {
                event.preventDefault()
                const article = root.current?.querySelector('article')
                if (comment.trim() && selection.id) {
                  updateMarkdownComment(draftKey, selection.id, comment.trim())
                  close()
                } else if (comment.trim() && article) {
                  addMarkdownComment(draftKey, {
                    origin: {
                      projectId: origin.projectId,
                      threadId: origin.threadId,
                      path: origin.path,
                      displayName: origin.displayName
                    },
                    anchor: captureMarkdownQuote(article, selection.range),
                    id: crypto.randomUUID(),
                    path,
                    start: selection.start,
                    end: selection.end,
                    quote: selection.quote,
                    comment: comment.trim()
                  })
                  close()
                }
              }}
            >
              <Textarea
                ref={input}
                rows={3}
                placeholder={t('files.selectionComment') + '…'}
                style={{ fontSize: 13 }}
                className="field-sizing-content max-h-48 min-h-20 resize-none rounded-none border-0 bg-transparent px-1.5 leading-relaxed focus-visible:ring-0"
                aria-label={t('files.selectionComment')}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
              <div className="flex justify-end gap-1">
                <Button type="button" variant="ghost" size="sm" onClick={close}>
                  {t('common.cancel')}
                </Button>
                <Button type="submit" size="sm" disabled={!comment.trim()}>
                  {t(selection.id ? 'common.save' : 'files.addCommentToMessage')}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </>
  )
}
