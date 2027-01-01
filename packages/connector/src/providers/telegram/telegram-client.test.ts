import { expect, it } from 'vitest'
import { MockTelegramApi } from './mock-telegram-api.test-fixture.js'
import { TelegramClient } from './telegram-client.js'

it('sets the requested emoji on the exact Telegram message and reports a rejected reaction', async () => {
  const api = new MockTelegramApi()
  const token = api.bot(100, 'FixtureBot')
  const client = new TelegramClient(api.fetch)
  const input = { chatId: '-1001234567890', messageId: '42', emoji: '🫡' }
  await expect(client.setMessageReaction(token, input)).resolves.toBeUndefined()
  api.failNextReaction(100)
  await expect(client.setMessageReaction(token, input)).rejects.toMatchObject({
    kind: 'rejected',
    options: { reason: 'reaction' }
  })
  const call = {
    botId: 100,
    method: 'setMessageReaction',
    body: {
      chat_id: '-1001234567890',
      message_id: 42,
      reaction: [{ type: 'emoji', emoji: '🫡' }]
    }
  }
  expect(api.calls).toEqual([call, call])
})
