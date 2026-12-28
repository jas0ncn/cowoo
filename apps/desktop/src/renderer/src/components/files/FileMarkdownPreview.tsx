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
    if (!line || !root.current) return
    const article = root.current.querySelector('article')
    const target = markdownLineTarget(root.current, line)
    let anchor = commentAnchor
    if (!anchor && article && commentQuote) {
      if (target) {
        const before = document.createRange()
        before.selectNodeContents(article)
        before.setEndBefore(target)
        anchor = { offset: before.toString().length, text: commentQuote }
      } else {
        const idx = article.textContent?.indexOf(commentQuote) ?? -1
        if (idx >= 0) anchor = { offset: idx, text: commentQuote }
      }
    }
    const quote = article && anchor && restoreMarkdownQuote(article, anchor)
    const highlightEl = (quote?.startContainer.parentElement ?? target) as HTMLElement | null
    if (highlightEl) {
      const details = highlightEl.closest('details')
      if (details) details.open = true
      highlightEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      highlightEl.setAttribute('data-selection-highlighted', 'true')
      highlightEl.classList.add('bg-brand-soft', 'rounded-sm')
    }
    if (quote) {
      const highlights = CSS.highlights.get('markdown-comment-jump') ?? new Highlight()
      highlights.add(quote)
      CSS.highlights.set('markdown-comment-jump', highlights)
      const sel = window.getSelection()
      if (sel) {
        sel.removeAllRanges()
        sel.addRange(quote.cloneRange())
      }
      const clear = () => {
        highlights.delete(quote)
        highlightEl?.removeAttribute('data-selection-highlighted')
        highlightEl?.classList.remove('bg-brand-soft', 'rounded-sm')
      }
      const timeout = window.setTimeout(clear, 3500)
      return () => {
        window.clearTimeout(timeout)
        clear()
      }
    }
    if (target) {
      const animation = target.animate(
        [{ backgroundColor: 'var(--brand-soft)' }, { backgroundColor: 'transparent' }],
        { duration: 2500 }
      )
      const timeout = window.setTimeout(() => {
        target.removeAttribute('data-selection-highlighted')
        target.classList.remove('bg-brand-soft', 'rounded-sm')
      }, 3500)
      return () => {
        animation.cancel()
        window.clearTimeout(timeout)
        target.removeAttribute('data-selection-highlighted')
        target.classList.remove('bg-brand-soft', 'rounded-sm')
      }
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
          fullText={props.text}
        />
      )}
    </div>
  )
}
