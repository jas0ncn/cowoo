import type { DiscussionMessage, DiscussionPage, ThreadDiscussion } from '@cowoo/shared'
export interface DiscussionPages {
  earlierByDiscussion: Record<string, DiscussionPage['earlierByAgent']>
  peekMessagesByDiscussion: Record<string, DiscussionMessage[]>
  peekLoadingByDiscussion: Record<string, boolean>
  peekLoadingMoreByDiscussion: Record<string, boolean>
  peekHasMoreByDiscussion: Record<string, boolean>
  peekNextBeforeByDiscussion: Record<string, string | undefined>
  peekTotalCountByDiscussion: Record<string, number>
}
export const emptyPages: DiscussionPages = {
  earlierByDiscussion: {},
  peekMessagesByDiscussion: {},
  peekLoadingByDiscussion: {},
  peekLoadingMoreByDiscussion: {},
  peekHasMoreByDiscussion: {},
  peekNextBeforeByDiscussion: {},
  peekTotalCountByDiscussion: {}
}
export function clearPages(state: DiscussionPages, ids: string[]) {
  const pages = { ...emptyPages }
  for (const key of Object.keys(pages) as (keyof DiscussionPages)[]) {
    const map = { ...state[key] }
    for (const id of ids) delete map[id]
    Object.assign(pages, { [key]: map })
  }
  return pages
}
function cancelPending(m: DiscussionMessage): DiscussionMessage {
  return m.deliveryStatus === 'queued' || m.deliveryStatus === 'pending_confirm'
    ? { ...m, deliveryStatus: 'cancelled' }
    : m
}
export function cancelCached(state: DiscussionPages, id: string) {
  const rows = state.peekMessagesByDiscussion[id]
  return rows
    ? {
        peekMessagesByDiscussion: {
          ...state.peekMessagesByDiscussion,
          [id]: rows.map(cancelPending)
        }
      }
    : {}
}
export function mergePage(
  state: DiscussionPages & { discussionsByThread: Record<string, ThreadDiscussion[]> },
  threadId: string,
  id: string,
  page: DiscussionPage,
  older: boolean
) {
  const closed = state.discussionsByThread[threadId]?.some(
    (d) => d.id === id && d.status === 'closed'
  )
  const existing = state.peekMessagesByDiscussion[id] ?? []
  const cached = new Map(existing.map((m) => [m.id, m]))
  const rows = new Map(
    page.messages.map((m) => {
      const prior = cached.get(m.id)
      return [
        m.id,
        prior?.deliveryStatus === 'dispatched' ||
        (prior?.deliveryStatus === 'cancelled' && m.deliveryStatus !== 'dispatched')
          ? prior
          : m
      ]
    })
  )
  const tail = existing.filter(
    (m) => !rows.has(m.id) && (older || m.createdAt >= (page.messages.at(-1)?.createdAt ?? 0))
  )
  const merged = [...rows.values(), ...tail]
  const total = older
    ? Math.max(page.totalCount, state.peekTotalCountByDiscussion[id] ?? 0)
    : page.totalCount + tail.length
  return {
    peekMessagesByDiscussion: {
      ...state.peekMessagesByDiscussion,
      [id]: closed ? merged.map(cancelPending) : merged
    },
    earlierByDiscussion: { ...state.earlierByDiscussion, [id]: page.earlierByAgent },
    peekHasMoreByDiscussion: { ...state.peekHasMoreByDiscussion, [id]: page.hasMore },
    peekNextBeforeByDiscussion: { ...state.peekNextBeforeByDiscussion, [id]: page.nextBefore },
    peekTotalCountByDiscussion: { ...state.peekTotalCountByDiscussion, [id]: total }
  }
}

type DiscussionCache = DiscussionPages & { discussionsByThread: Record<string, ThreadDiscussion[]> }
export function appendPeerMessage(state: DiscussionCache, id: string, message: DiscussionMessage) {
  const existing = state.peekMessagesByDiscussion[id]
  if (!existing && !state.peekLoadingByDiscussion[id]) return state
  const rows = existing ?? []
  const index = rows.findIndex((m) => m.id === message.id)
  const prior = rows[index]
  if (!prior && rows.length && message.createdAt < rows[0]!.createdAt) return state
  if (prior?.deliveryStatus === 'dispatched') return state
  const closed = state.discussionsByThread[message.threadId]?.some(
    (d) => d.id === id && d.status === 'closed'
  )
  const incoming = closed ? cancelPending(message) : message
  return {
    peekMessagesByDiscussion: {
      ...state.peekMessagesByDiscussion,
      [id]: prior ? rows.with(index, incoming) : [...rows, incoming]
    },
    peekTotalCountByDiscussion: {
      ...state.peekTotalCountByDiscussion,
      [id]: (state.peekTotalCountByDiscussion[id] ?? rows.length) + (prior ? 0 : 1)
    }
  }
}
export function resumeCached(state: DiscussionCache, d: ThreadDiscussion) {
  const rows = state.peekMessagesByDiscussion[d.id]
  if (
    !rows ||
    d.status !== 'open' ||
    !state.discussionsByThread[d.threadId]?.some(
      (item) => item.id === d.id && item.status === 'paused_guard'
    )
  )
    return {}
  return {
    peekMessagesByDiscussion: {
      ...state.peekMessagesByDiscussion,
      [d.id]: rows.map((m) =>
        m.deliveryStatus === 'pending_confirm' ? { ...m, deliveryStatus: 'queued' as const } : m
      )
    }
  }
}
