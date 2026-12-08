const storageCache = new Map<string, string[] | null>()

/** Recipient IDs are stored beside the draft so a thread restores its assignees. */
export function composerRecipientsKey(draftKey: string): string {
  return `${draftKey}/recipients`
}

export function readComposerRecipientIds(key: string): string[] | null {
  const cached = storageCache.get(key)
  if (cached !== undefined) {
    return cached
  }
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    const ids = Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : null
    storageCache.set(key, ids)
    return ids
  } catch {
    return null
  }
}

export function writeComposerRecipientIds(key: string, ids: readonly string[]): void {
  const next = [...ids]
  storageCache.set(key, next)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    /* Keep recipients in this window when persistent storage is unavailable. */
  }
}
