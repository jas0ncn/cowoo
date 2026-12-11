import { useLayoutEffect, useRef, type ComponentProps, type RefObject } from 'react'
import { useMarkdownComments } from '@/state/markdown-comments'
import { FileMarkdown } from './FileMarkdown'
import { MarkdownSelectionComment } from './MarkdownSelectionComment'
import { restoreMarkdownQuote } from './markdown-quote-anchor'
import type { MarkdownComment } from '@/state/markdown-comments'
import { markdownLineTarget } from './markdown-source-lines'

export function FileMarkdownPreview({
  line,
  lineRequest,
  origin,
  commentAnchor,
  commentQuote,
  findRef,
  ...props
}: ComponentProps<typeof FileMarkdown> & {
  origin: NonNullable<MarkdownComment['origin']>
  commentAnchor?: MarkdownComment['anchor']
  commentQuote?: string
  line?: number
  lineRequest?: number
  findRef: RefObject<HTMLDivElement | null>
}) {
  const root = useRef<HTMLDivElement>(null)
  const draftKey = useMarkdownComments((s) => s.activeDraft)
  useLayoutEffect(() => {
    if (!line || !root.current) {
      return
    }
    const article = root.current.querySelector('article')
    const target = markdownLineTarget(root.current, line)
    let anchor = commentAnchor
    if (!anchor && article && target && commentQuote) {
      const before = document.createRange()
      before.selectNodeContents(article)
      before.setEndBefore(target)
      anchor = { offset: before.toString().length, text: commentQuote }
    }
    const quote = article && anchor && restoreMarkdownQuote(article, anchor)
    if (quote) {
      const el = quote.startContainer.parentElement
      const details = el?.closest('details')
      if (details) details.open = true
      el?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const highlights = CSS.highlights.get('markdown-comment-jump') ?? new Highlight()
      highlights.add(quote)
      CSS.highlights.set('markdown-comment-jump', highlights)
      const clear = () => {
        highlights.delete(quote)
      }
      const timeout = window.setTimeout(clear, 2500)
      return () => {
        window.clearTimeout(timeout)
        clear()
      }
    }
    if (target) {
      const details = target.closest('details')
      if (details) {
        details.open = true
      }
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const animation = target.animate(
        [{ backgroundColor: 'var(--brand-soft)' }, { backgroundColor: 'transparent' }],
        { duration: 1500 }
      )
      return () => animation.cancel()
    }
  }, [commentAnchor, commentQuote, line, lineRequest, props.path, props.text])
  return (
    <div ref={root} className="relative outline-none" tabIndex={-1}>
      <div ref={findRef}>
        <FileMarkdown {...props} sourceLines />
      </div>
      {draftKey && (
        <MarkdownSelectionComment
          key={`${draftKey}/${props.path}/${lineRequest ?? ''}`}
          origin={origin}
          root={root}
          draftKey={draftKey}
          path={props.path}
        />
      )}
    </div>
  )
}
