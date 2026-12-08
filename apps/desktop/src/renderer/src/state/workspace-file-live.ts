import { create } from 'zustand'

export interface WorkspaceFileLiveUpdate {
  revision: string | null
  deleted: boolean
}

export function workspaceFileLiveKey(
  projectId: string,
  threadId: string | null,
  path: string
): string {
  return JSON.stringify([projectId, threadId, path])
}

const acknowledgedRevisions = new Map<string, string>()

/** Records the revision this client just wrote so the watcher echo does not reload the editor. */
export function acknowledgeWorkspaceFileRevision(key: string, revision: string): void {
  acknowledgedRevisions.set(key, revision)
}

interface WorkspaceFileLiveState {
  signals: Record<string, number>
  updates: Record<string, WorkspaceFileLiveUpdate | undefined>
  noteUpdate(
    projectId: string,
    threadId: string | null,
    path: string,
    update: WorkspaceFileLiveUpdate
  ): void
  clearUpdate(key: string): void
}

export const useWorkspaceFileLiveStore = create<WorkspaceFileLiveState>((set, get) => ({
  signals: {},
  updates: {},
  noteUpdate(projectId, threadId, path, update) {
    const key = workspaceFileLiveKey(projectId, threadId, path)
    if (update.revision !== null && acknowledgedRevisions.get(key) === update.revision) return
    set({
      signals: { ...get().signals, [key]: (get().signals[key] ?? 0) + 1 },
      updates: { ...get().updates, [key]: update }
    })
  },
  clearUpdate(key) {
    if (!get().updates[key]) return
    const updates = { ...get().updates }
    delete updates[key]
    set({ updates })
  }
}))
