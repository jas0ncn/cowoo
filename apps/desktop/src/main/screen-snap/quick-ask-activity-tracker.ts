import type { ScreenSnapActivity, ScreenSnapRecentSession } from '@cowoo/shared'

export class QuickAskActivityTracker {
  private sessions: ScreenSnapRecentSession[] = []

  constructor(private readonly publish: (sessions: ScreenSnapRecentSession[]) => void) {}

  register(session: ScreenSnapRecentSession) {
    this.sessions = [
      session,
      ...this.sessions.filter(({ threadId }) => threadId !== session.threadId)
    ].slice(0, 3)
    this.publish(this.sessions)
  }

  sync(activity: ScreenSnapActivity[]) {
    let changed = false
    this.sessions = this.sessions
      .map((session) => {
        const next = activity.find(({ threadId }) => threadId === session.threadId)
        if (
          !next ||
          (next.status === session.status &&
            next.unreadCount === session.unreadCount &&
            (!next.previewText || next.previewText === session.previewText))
        )
          return session
        changed = true
        return {
          ...session,
          ...next,
          previewText: next.previewText || session.previewText,
          updatedAt: Date.now()
        }
      })
      .toSorted((a, b) => b.updatedAt - a.updatedAt)
    if (changed) this.publish(this.sessions)
  }

  recall(threadId: string) {
    return this.sessions.find((session) => session.threadId === threadId)
  }
}
