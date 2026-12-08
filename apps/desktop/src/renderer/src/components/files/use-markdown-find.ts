import { useEffect, useId, useRef, type RefObject } from 'react'
import {
  compileFindPattern,
  EMPTY_FIND_RESULT,
  MARKDOWN_FIND_LIMIT,
  type FileFindHandle,
  type FileFindQuery,
  type FileFindResult
} from './file-find'

interface MarkdownFindParams {
  containerRef: RefObject<HTMLElement | null>
  scrollRef: RefObject<HTMLElement | null>
  contentKey: string
  enabled: boolean
  query: FileFindQuery
  handleRef: RefObject<FileFindHandle | null>
  onResult(result: FileFindResult): void
}

interface MarkdownMatches {
  ranges: Range[]
  truncated: boolean
  active: number
}

const styleCache = new Map<string, HTMLStyleElement>()

function ensureHighlightStyle(id: string): void {
  if (styleCache.has(id)) return
  const style = document.createElement('style')
  style.dataset.cowooFind = id
  style.textContent = `::highlight(${id}-all){background-color:color-mix(in srgb,var(--status-attention,#eab308) 32%,transparent)}
::highlight(${id}-active){background-color:color-mix(in srgb,var(--brand,#4c6ef5) 55%,transparent)}`
  document.head.appendChild(style)
  styleCache.set(id, style)
}

function collectRanges(
  root: HTMLElement,
  pattern: RegExp
): { ranges: Range[]; truncated: boolean } {
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const tag = node.parentElement?.tagName
      return tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT'
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
    }
  })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue
    if (!text) continue
    pattern.lastIndex = 0
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1
        continue
      }
      const range = document.createRange()
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      ranges.push(range)
      if (ranges.length >= MARKDOWN_FIND_LIMIT) return { ranges, truncated: true }
    }
  }
  return { ranges, truncated: false }
}

function scrollRangeIntoView(range: Range, container: HTMLElement): void {
  const rect = range.getBoundingClientRect()
  const box = container.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return
  if (rect.top >= box.top && rect.bottom <= box.bottom) return
  container.scrollTop += rect.top - box.top - box.height / 2 + rect.height / 2
}

export function useMarkdownFind({
  containerRef,
  scrollRef,
  contentKey,
  enabled,
  query,
  handleRef,
  onResult
}: MarkdownFindParams): void {
  const id = `cowoo-find-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const state = useRef<MarkdownMatches>({ ranges: [], truncated: false, active: -1 })
  const reportRef = useRef(onResult)
  reportRef.current = onResult

  const apply = (scroll: boolean) => {
    const { ranges, active, truncated } = state.current
    const all = new Highlight()
    for (const range of ranges) all.add(range)
    CSS.highlights.set(`${id}-all`, all)
    const activeRange = active >= 0 ? ranges[active] : undefined
    if (activeRange) {
      CSS.highlights.set(`${id}-active`, new Highlight(activeRange))
      if (scroll && scrollRef.current) scrollRangeIntoView(activeRange, scrollRef.current)
    } else {
      CSS.highlights.delete(`${id}-active`)
    }
    reportRef.current({ total: ranges.length, active, truncated })
  }

  useEffect(() => {
    handleRef.current = {
      step(forward) {
        const matches = state.current
        const count = matches.ranges.length
        if (count === 0) return
        matches.active = (matches.active + (forward ? 1 : -1) + count) % count
        apply(true)
      }
    }
    return () => {
      handleRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      state.current = { ranges: [], truncated: false, active: -1 }
      CSS.highlights.delete(`${id}-all`)
      CSS.highlights.delete(`${id}-active`)
      reportRef.current(EMPTY_FIND_RESULT)
      return
    }
    ensureHighlightStyle(id)
    const pattern = compileFindPattern(query)
    if (!pattern || !containerRef.current) {
      state.current = { ranges: [], truncated: false, active: -1 }
      CSS.highlights.delete(`${id}-all`)
      CSS.highlights.delete(`${id}-active`)
      reportRef.current(EMPTY_FIND_RESULT)
      return
    }
    const { ranges, truncated } = collectRanges(containerRef.current, pattern)
    state.current = { ranges, truncated, active: ranges.length > 0 ? 0 : -1 }
    apply(true)
  }, [enabled, query, contentKey, id])

  useEffect(() => {
    return () => {
      CSS.highlights.delete(`${id}-all`)
      CSS.highlights.delete(`${id}-active`)
    }
  }, [id])
}
