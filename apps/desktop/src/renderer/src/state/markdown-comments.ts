import type { MarkdownQuoteAnchor } from '@/components/files/markdown-quote-anchor'
import type { WorkspaceFileTab } from './workspace-tool-tabs'
import { create } from 'zustand'

export interface MarkdownComment {
  id: string
  path: string
  start: number
  end: number
  quote: string
  origin?: Pick<WorkspaceFileTab, 'projectId' | 'threadId' | 'path' | 'displayName'>
  anchor?: MarkdownQuoteAnchor
  comment: string
}

export const emptyComments: readonly MarkdownComment[] = []
export const useMarkdownComments = create<{
  activeDraft: string | null
  drafts: Record<string, readonly MarkdownComment[]>
}>(() => ({ activeDraft: null, drafts: {} }))

export function addMarkdownComment(key: string, item: MarkdownComment) {
  useMarkdownComments.setState(({ drafts }) => ({
    drafts: { ...drafts, [key]: [...(drafts[key] ?? []), item] }
  }))
}

export function updateMarkdownComment(key: string, id: string, comment: string) {
  useMarkdownComments.setState(({ drafts }) => ({
    drafts: {
      ...drafts,
      [key]: (drafts[key] ?? []).map((item) => (item.id === id ? { ...item, comment } : item))
    }
  }))
}

export function removeMarkdownComments(key: string, items: readonly MarkdownComment[]) {
  if (items.length) {
    useMarkdownComments.setState(({ drafts }) => ({
      drafts: { ...drafts, [key]: drafts[key]?.filter((item) => !items.includes(item)) ?? [] }
    }))
  }
}

export function commentLocation(item: MarkdownComment) {
  return `${item.path}:${item.start}${item.end === item.start ? '' : `-${item.end}`}`
}

export function formatMarkdownComments(items: readonly MarkdownComment[]) {
  return items
    .map((item) => {
      const body = `${commentLocation(item)}\n\n${item.quote}\n\nComment: ${item.comment}`
      // Quoted mentions and nested Markdown fences must stay literal when routing the message.
      const runs = body.match(/`+/g) ?? []
      const fence = '`'.repeat(runs.reduce((size, run) => Math.max(size, run.length + 1), 3))
      return `${fence}cowoo-comment ${item.quote.length}${item.anchor ? ` ${item.anchor.offset}` : ''}\n${body}\n${fence}`
    })
    .join('\n\n')
}
