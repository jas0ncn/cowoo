import { expect, it } from 'vitest'
import { telegramBotUrl, telegramExternalUrl } from './telegram-links'

it('opens only HTTPS Telegram links and plain bot handles', () => {
  expect(telegramBotUrl('@ExampleBot')).toBe('https://t.me/ExampleBot')
  expect(telegramBotUrl('ExampleBot?start=other')).toBeNull()
  expect(telegramExternalUrl('https://t.me/c/1234/5/6')).toBe('https://t.me/c/1234/5/6')
  for (const url of [
    'tg://resolve?domain=ExampleBot',
    'http://t.me/ExampleBot',
    'https://t.me.example.org/ExampleBot',
    'https://evil.example@t.me/ExampleBot',
    'https://t.me:1234/ExampleBot'
  ]) {
    expect(telegramExternalUrl(url)).toBeNull()
  }
})
