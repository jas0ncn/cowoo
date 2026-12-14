import type { DaemonRuntimeInfo, InteractionResponseInput, PendingInteraction } from '@cowoo/shared'
import { create } from 'zustand'
import { conversationApiPath, daemonFetch } from '@/lib/daemon-client'

export const EMPTY_INTERACTIONS: readonly PendingInteraction[] = []

type InteractionDelta =
  | { readonly kind: 'add'; readonly interaction: PendingInteraction }
  | { readonly kind: 'remove'; readonly threadId: string; readonly requestId: string }

let nextSyncToken = 0
const activeSyncs = new Map<number, InteractionDelta[]>()

function recordSyncDelta(delta: InteractionDelta): void {
  for (const deltas of activeSyncs.values()) {
    deltas.push(delta)
  }
}

interface ThreadInteractionsState {
  interactionsByThread: Record<string, PendingInteraction[]>
  busyRequestId: string | null

  beginSync(): number
  cancelSync(syncToken: number): void
  hydrateAll(interactions: readonly PendingInteraction[], syncToken: number): void
  loadInteractions(daemon: DaemonRuntimeInfo, threadId: string): Promise<void>
  addInteraction(interaction: PendingInteraction): void
  removeInteraction(threadId: string, requestId: string): void
  clearThread(threadId: string): void
  clearThreads(threadIds: readonly string[]): void
  respond(
    daemon: DaemonRuntimeInfo,
    interaction: PendingInteraction,
    response: InteractionResponseInput
  ): Promise<void>
}

export const useThreadInteractionsStore = create<ThreadInteractionsState>((set, get) => ({
  interactionsByThread: {},
  busyRequestId: null,

  beginSync() {
    const token = ++nextSyncToken
    activeSyncs.set(token, [])
    return token
  },

  cancelSync(syncToken) {
    activeSyncs.delete(syncToken)
  },

  hydrateAll(interactions, syncToken) {
    const deltas = activeSyncs.get(syncToken) ?? []
    activeSyncs.delete(syncToken)
    if (syncToken !== nextSyncToken) return

    const nextByThread: Record<string, PendingInteraction[]> = {}
    for (const interaction of interactions) {
      const list = nextByThread[interaction.threadId]
      if (list) list.push(interaction)
      else nextByThread[interaction.threadId] = [interaction]
    }
    for (const delta of deltas) {
      if (delta.kind === 'add') {
        const list = nextByThread[delta.interaction.threadId] ?? []
        if (!list.some((item) => item.requestId === delta.interaction.requestId)) {
          nextByThread[delta.interaction.threadId] = [...list, delta.interaction]
        }
      } else {
        const list = nextByThread[delta.threadId]
        if (!list) continue
        const filtered = list.filter((item) => item.requestId !== delta.requestId)
        if (filtered.length > 0) nextByThread[delta.threadId] = filtered
        else delete nextByThread[delta.threadId]
      }
    }
    set({ interactionsByThread: nextByThread })
  },

  async loadInteractions(daemon, threadId) {
    const before = get().interactionsByThread[threadId]
    try {
      const { interactions } = await daemonFetch<{ interactions: PendingInteraction[] }>(
        daemon,
        `${conversationApiPath(threadId)}/interactions`
      )
      set((state) =>
        state.interactionsByThread[threadId] === before
          ? {
              interactionsByThread: { ...state.interactionsByThread, [threadId]: interactions }
            }
          : state
      )
    } catch {
      return
    }
  },

  addInteraction(interaction) {
    recordSyncDelta({ kind: 'add', interaction })
    set((state) => {
      const existing = state.interactionsByThread[interaction.threadId] ?? []
      if (existing.some((item) => item.requestId === interaction.requestId)) {
        return state
      }
      return {
        interactionsByThread: {
          ...state.interactionsByThread,
          [interaction.threadId]: [...existing, interaction]
        }
      }
    })
  },

  removeInteraction(threadId, requestId) {
    recordSyncDelta({ kind: 'remove', threadId, requestId })
    set((state) => {
      const existing = state.interactionsByThread[threadId]
      if (!existing) return state
      const next = existing.filter((item) => item.requestId !== requestId)
      if (next.length === existing.length) return state
      const interactionsByThread = { ...state.interactionsByThread }
      if (next.length > 0) interactionsByThread[threadId] = next
      else delete interactionsByThread[threadId]
      return { interactionsByThread }
    })
  },

  clearThread(threadId) {
    set((state) => {
      if (!(threadId in state.interactionsByThread)) return state
      const interactionsByThread = { ...state.interactionsByThread }
      delete interactionsByThread[threadId]
      return { interactionsByThread }
    })
  },

  clearThreads(threadIds) {
    if (threadIds.length === 0) return
    set((state) => {
      let interactionsByThread = state.interactionsByThread
      for (const threadId of threadIds) {
        if (!(threadId in interactionsByThread)) continue
        if (interactionsByThread === state.interactionsByThread) {
          interactionsByThread = { ...state.interactionsByThread }
        }
        delete interactionsByThread[threadId]
      }
      return interactionsByThread === state.interactionsByThread ? state : { interactionsByThread }
    })
  },

  async respond(daemon, interaction, response) {
    set({ busyRequestId: interaction.requestId })
    try {
      await daemonFetch<{ ok: boolean }>(
        daemon,
        `/api/interactions/${interaction.requestId}/respond`,
        {
          method: 'POST',
          body: JSON.stringify(response)
        }
      )
      recordSyncDelta({
        kind: 'remove',
        threadId: interaction.threadId,
        requestId: interaction.requestId
      })
      set((state) => {
        const existing = state.interactionsByThread[interaction.threadId] ?? []
        const next = existing.filter((item) => item.requestId !== interaction.requestId)
        const interactionsByThread = { ...state.interactionsByThread }
        if (next.length > 0) interactionsByThread[interaction.threadId] = next
        else delete interactionsByThread[interaction.threadId]
        return { interactionsByThread }
      })
    } finally {
      set({ busyRequestId: null })
    }
  }
}))
