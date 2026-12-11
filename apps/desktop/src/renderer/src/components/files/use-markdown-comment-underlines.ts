import { useLayoutEffect, useState, type RefObject } from 'react'
import { emptyComments, useMarkdownComments, type MarkdownComment } from '@/state/markdown-comments'
import { restoreMarkdownQuote } from './markdown-quote-anchor'

interface CommentMarker {
  item: MarkdownComment
  range: Range
  number: number
  top: number
  left: number
}

export function useMarkdownCommentUnderlines(
  root: RefObject<HTMLDivElement | null>,
  draftKey: string,
  origin: NonNullable<MarkdownComment['origin']>,
  path: string
) {
  const comments = useMarkdownComments((s) => s.drafts[draftKey] ?? emptyComments)
  const [markers, setMarkers] = useState<CommentMarker[]>([])
  useLayoutEffect(() => {
    const host = root.current
    const article = host?.querySelector('article')
    const items = comments.filter(
      (item) =>
        item.path === path &&
        item.origin?.projectId === origin.projectId &&
        item.origin.threadId === origin.threadId &&
        item.anchor
    )
    if (!host || !article || !items.length) {
      setMarkers([])
      return
    }
    const name = 'markdown-draft-comments'
    const highlights = CSS.highlights.get(name) ?? new Highlight()
    let ranges: CommentMarker[] = []
    function clear() {
      for (const marker of ranges) highlights.delete(marker.range)
      ranges = []
    }
    function place() {
      const bounds = host!.getBoundingClientRect()
      const positioned = ranges
        .flatMap((marker) => {
          const rect = Array.from(marker.range.getClientRects()).findLast(
            (r) => r.width > 0 && r.height > 0
          )
          return rect
            ? [
                {
                  ...marker,
                  top: rect.bottom - bounds.top - 2,
                  left: Math.max(2, Math.min(rect.right - bounds.left + 2, bounds.width - 34))
                }
              ]
            : []
        })
        .toSorted((a, b) => a.top - b.top)
      for (const [index, marker] of positioned.entries()) {
        for (const previous of positioned.slice(0, index)) {
          if (
            Math.abs(marker.left - previous.left) < 34 &&
            Math.abs(marker.top - previous.top) < 26
          ) {
            marker.top = previous.top + 26
          }
        }
      }
      setMarkers(positioned)
    }
    function refresh() {
      clear()
      for (const item of items) {
        const range = restoreMarkdownQuote(article!, item.anchor!)
        if (range) {
          highlights.add(range)
          ranges.push({ item, range, number: comments.indexOf(item) + 1, top: 0, left: 0 })
        }
      }
      place()
    }
    CSS.highlights.set(name, highlights)
    refresh()
    const observer = new MutationObserver(refresh)
    observer.observe(article, { subtree: true, childList: true, characterData: true })
    const resize = new ResizeObserver(place)
    resize.observe(article)
    return () => {
      observer.disconnect()
      resize.disconnect()
      clear()
    }
  }, [root, comments, origin.projectId, origin.threadId, path])
  return markers
}
