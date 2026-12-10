import type { AgentGrowthEvent, ProjectDomainMapFreshness } from '@cowoo/shared'
import { create } from 'zustand'

export interface GrowthToastItem {
  readonly event: AgentGrowthEvent
  readonly remainingMs: number
  readonly paused: boolean
  readonly startedAt: number
}

interface GrowthEventsStore {
  events: readonly AgentGrowthEvent[]
  unreadCount: number
  toasts: readonly GrowthToastItem[]
  freshnessByProject: Record<string, ProjectDomainMapFreshness>
  diffDialogEventId: string | null

  hydrate: (events: readonly AgentGrowthEvent[], unreadCount?: number) => void
  pushEvent: (event: AgentGrowthEvent) => void
  updateEvent: (event: AgentGrowthEvent) => void
  markAllReadLocally: (readAt?: number) => void
  dismissToast: (eventId: string) => void
  pauseToast: (eventId: string) => void
  resumeToast: (eventId: string) => void
  setProjectFreshness: (projectId: string, freshness: ProjectDomainMapFreshness) => void
  openDiffDialog: (eventId: string) => void
  closeDiffDialog: () => void
}

export const EMPTY_GROWTH_EVENTS: readonly AgentGrowthEvent[] = Object.freeze([])
export const EMPTY_GROWTH_TOASTS: readonly GrowthToastItem[] = Object.freeze([])

const TOAST_TTL_MS = 6000
const MAX_VISIBLE_TOASTS = 3
const MAX_STORED_EVENTS = 100

const toastTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearToastTimer(eventId: string): void {
  const timer = toastTimers.get(eventId)
  if (timer !== undefined) {
    clearTimeout(timer)
    toastTimers.delete(eventId)
  }
}

function sortAndTrimEvents(events: readonly AgentGrowthEvent[]): AgentGrowthEvent[] {
  const byId = new Map<string, AgentGrowthEvent>()
  for (const item of events) byId.set(item.id, item)
  return [...byId.values()]
    .toSorted((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_STORED_EVENTS)
}

function countUnread(events: readonly AgentGrowthEvent[]): number {
  return events.reduce((acc, item) => (item.readAt === null ? acc + 1 : acc), 0)
}

export const useGrowthEventsStore = create<GrowthEventsStore>((set, get) => {
  const scheduleDismiss = (eventId: string, delayMs: number) => {
    clearToastTimer(eventId)
    const timer = setTimeout(
      () => {
        toastTimers.delete(eventId)
        set((state) => ({
          toasts: state.toasts.filter((toast) => toast.event.id !== eventId)
        }))
      },
      Math.max(0, delayMs)
    )
    toastTimers.set(eventId, timer)
  }

  return {
    events: EMPTY_GROWTH_EVENTS,
    unreadCount: 0,
    toasts: EMPTY_GROWTH_TOASTS,
    freshnessByProject: {},
    diffDialogEventId: null,

    hydrate(events, unreadCount) {
      const sorted = sortAndTrimEvents(events)
      set({
        events: sorted,
        unreadCount: typeof unreadCount === 'number' ? unreadCount : countUnread(sorted)
      })
    },

    pushEvent(event) {
      set((state) => {
        const nextEvents = sortAndTrimEvents([event, ...state.events])
        const shouldToast = event.kind !== 'reverted' && event.readAt === null
        if (!shouldToast) {
          return { events: nextEvents, unreadCount: countUnread(nextEvents) }
        }
        const existing = state.toasts.filter((toast) => toast.event.id !== event.id)
        const nextToast: GrowthToastItem = {
          event,
          remainingMs: TOAST_TTL_MS,
          paused: false,
          startedAt: Date.now()
        }
        const combined = [nextToast, ...existing]
        const evicted = combined.slice(MAX_VISIBLE_TOASTS)
        for (const item of evicted) clearToastTimer(item.event.id)
        scheduleDismiss(event.id, TOAST_TTL_MS)
        return {
          events: nextEvents,
          unreadCount: countUnread(nextEvents),
          toasts: combined.slice(0, MAX_VISIBLE_TOASTS)
        }
      })
    },

    updateEvent(event) {
      const dismiss = event.revertedAt !== null || event.metadata.revisionsPruned === true
      if (dismiss) {
        clearToastTimer(event.id)
      }
      set((state) => {
        const hasEvent = state.events.some((item) => item.id === event.id)
        const nextEvents = hasEvent
          ? state.events.map((item) => (item.id === event.id ? event : item))
          : sortAndTrimEvents([event, ...state.events])
        const nextToasts = dismiss
          ? state.toasts.filter((toast) => toast.event.id !== event.id)
          : state.toasts.map((toast) => (toast.event.id === event.id ? { ...toast, event } : toast))
        return {
          events: nextEvents,
          unreadCount: countUnread(nextEvents),
          toasts: nextToasts
        }
      })
    },

    markAllReadLocally(readAt = Date.now()) {
      set((state) => ({
        events: state.events.map((event) => (event.readAt === null ? { ...event, readAt } : event)),
        unreadCount: 0
      }))
    },

    dismissToast(eventId) {
      clearToastTimer(eventId)
      set((state) => ({
        toasts: state.toasts.filter((toast) => toast.event.id !== eventId)
      }))
    },

    pauseToast(eventId) {
      const current = get().toasts.find((toast) => toast.event.id === eventId)
      if (!current || current.paused) return
      clearToastTimer(eventId)
      const elapsed = Date.now() - current.startedAt
      const remainingMs = Math.max(0, current.remainingMs - elapsed)
      set((state) => ({
        toasts: state.toasts.map((toast) =>
          toast.event.id === eventId ? { ...toast, paused: true, remainingMs } : toast
        )
      }))
    },

    resumeToast(eventId) {
      const current = get().toasts.find((toast) => toast.event.id === eventId)
      if (!current || !current.paused) return
      const now = Date.now()
      scheduleDismiss(eventId, current.remainingMs)
      set((state) => ({
        toasts: state.toasts.map((toast) =>
          toast.event.id === eventId ? { ...toast, paused: false, startedAt: now } : toast
        )
      }))
    },

    setProjectFreshness(projectId, freshness) {
      set((state) => ({
        freshnessByProject: { ...state.freshnessByProject, [projectId]: freshness }
      }))
    },

    openDiffDialog(eventId) {
      set({ diffDialogEventId: eventId })
    },

    closeDiffDialog() {
      set({ diffDialogEventId: null })
    }
  }
})
