import { isThreadArchived, type Thread } from '@cowoo/shared'

export function sortActiveTaskThreads(threads: readonly Thread[]): Thread[] {
  return threads
    .filter((thread) => !thread.directAgentId && !isThreadArchived(thread))
    .toSorted(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        (b.lastUserMessageAt ?? b.createdAt) - (a.lastUserMessageAt ?? a.createdAt) ||
        b.updatedAt - a.updatedAt
    )
}

export function sortArchivedTaskThreads(threads: readonly Thread[]): Thread[] {
  return threads
    .filter((thread) => !thread.directAgentId && isThreadArchived(thread))
    .toSorted(
      (a, b) =>
        (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt) || b.createdAt - a.createdAt
    )
}

export function nextActiveThreadAfterArchive(
  projectThreads: readonly Thread[],
  archivedThreadId: string,
  currentActiveThreadId: string | null
): string | null {
  if (currentActiveThreadId !== archivedThreadId) return currentActiveThreadId
  const active = sortActiveTaskThreads(projectThreads)
  const idx = active.findIndex((thread) => thread.id === archivedThreadId)
  if (idx < 0) return active[0]?.id ?? null
  return active[idx + 1]?.id ?? active[idx - 1]?.id ?? null
}

export function nextActiveThreadAfterDelete(
  projectThreads: readonly Thread[],
  deletedThread: Thread | undefined,
  currentActiveThreadId: string | null
): string | null {
  if (!deletedThread || currentActiveThreadId !== deletedThread.id) return currentActiveThreadId
  if (isThreadArchived(deletedThread)) {
    const archived = sortArchivedTaskThreads(projectThreads)
    const idx = archived.findIndex((thread) => thread.id === deletedThread.id)
    const adjacent = idx >= 0 ? (archived[idx + 1] ?? archived[idx - 1]) : archived[0]
    if (adjacent) return adjacent.id
    return sortActiveTaskThreads(projectThreads)[0]?.id ?? null
  }
  const active = sortActiveTaskThreads(projectThreads)
  const idx = active.findIndex((thread) => thread.id === deletedThread.id)
  if (idx < 0) return active[0]?.id ?? null
  return active[idx + 1]?.id ?? active[idx - 1]?.id ?? null
}
