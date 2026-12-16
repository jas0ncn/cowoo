type UserMessageSentListener = (threadId: string, createdAt: number) => void
let onUserMessageSent: UserMessageSentListener | null = null

export function setUserMessageSentListener(listener: UserMessageSentListener | null): void {
  onUserMessageSent = listener
}

export function notifyUserMessageSent(threadId: string, createdAt: number) {
  onUserMessageSent?.(threadId, createdAt)
}
