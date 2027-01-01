export interface TelegramBindRequest {
  readonly kind: 'project' | 'thread'
  readonly id: string
  readonly bot: string
}

export function telegramBotHandle(username: unknown): string | null {
  const handle = typeof username === 'string' && username.replace(/^@/, '')
  return handle && /^\w+$/.test(handle) ? handle : null
}

export function telegramBindLinks(request: TelegramBindRequest) {
  if (!request || (request.kind !== 'project' && request.kind !== 'thread')) return null
  const { kind, id, bot } = request
  const handle = telegramBotHandle(bot)
  if (!handle || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return null

  // Telegram inserts the URL on the first line and the command on the second.
  const url = kind === 'project' ? `cowoo://projects/${id}` : `cowoo://threads/${id}`
  const text = kind === 'project' ? `/bind@${handle} project:${id}` : `/bind@${handle}`
  const query = `url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
  return { native: `tg://msg_url?${query}`, https: `https://t.me/share/url?${query}` }
}
