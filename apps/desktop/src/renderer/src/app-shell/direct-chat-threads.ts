import type { Thread, ThreadActivity } from '@cowoo/shared'

export function selectParticipatedTaskThreads(
  threads: readonly Thread[],
  activityByThread: Readonly<Record<string, ThreadActivity | undefined>>,
  agentId: string
): Thread[] {
  return threads
    .filter((thread) => {
      if (thread.directAgentId) return false
      const participants =
        activityByThread[thread.id]?.participantAgentIds ?? thread.activity?.participantAgentIds
      return participants?.includes(agentId) === true
    })
    .toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
}
