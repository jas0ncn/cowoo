import { telegramBotHandle } from '../../../shared/telegram-bind'

export function telegramExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' &&
      url.hostname === 't.me' &&
      !url.username &&
      !url.password &&
      !url.port
      ? url.href
      : null
  } catch {
    return null
  }
}

export function telegramBotUrl(username: string | null | undefined): string | null {
  const handle = telegramBotHandle(username)
  return handle ? `https://t.me/${handle}` : null
}
