import { describe, expect, it, vi } from 'vitest'
import type { BotCredentials } from '../../connector-provider-adapter.js'
import { createFeishuChannel, inviteFeishuBots, removeFeishuBots } from './feishu-group-ops.js'
import type { FeishuApiTransport } from './feishu-http-client.js'

const CREDS: BotCredentials = {
  appId: 'cli_creator_bot',
  appSecret: 'sec_creator_secret',
  domain: 'feishu'
}

describe('feishu-group-ops', () => {
  it('creates group with chat_mode=group, group_message_type, set_bot_manager=true, union_id, uuid, and chunks >5 bots up to 15 cap', async () => {
    const requests: Array<{
      method: string
      path: string
      query?: Record<string, unknown>
      body?: Record<string, unknown>
    }> = []

    const transport: FeishuApiTransport = {
      requestJson: vi.fn(async (_creds, opts) => {
        requests.push({
          method: opts.method,
          path: opts.path,
          query: opts.query as Record<string, unknown>,
          body: opts.body as Record<string, unknown>
        })
        if (opts.path === '/open-apis/im/v1/chats') {
          return { code: 0, data: { chat_id: 'oc_group_123' } } as never
        }
        return {
          code: 0,
          data: { invalid_id_list: ['cli_bot_07'], not_existed_id_list: [] }
        } as never
      }),
      uploadFormData: vi.fn(async () => ({ code: 0, data: {} }) as never),
      downloadBinary: vi.fn(async () => ({ bytes: new Uint8Array() }))
    }

    // 16 extra bots + 1 creating bot = 17 total -> cap is 15 (14 extra max, 2 overflow).
    const botAppIds = Array.from(
      { length: 16 },
      (_, i) => `cli_bot_${String(i + 1).padStart(2, '0')}`
    )
    const created = await createFeishuChannel(transport, CREDS, {
      name: '[Cowoo] demo',
      chatMode: 'thread',
      ownerId: 'on_owner_1',
      botAppIds,
      idempotencyKey: 'idem-uuid-1'
    })

    expect(created.externalChatId).toBe('oc_group_123')
    expect(created.botCapReached).toBe(true)
    expect(created.skippedBotAppIds).toEqual(['cli_bot_15', 'cli_bot_16', 'cli_bot_07'])

    const createCall = requests[0]!
    expect(createCall.method).toBe('POST')
    expect(createCall.path).toBe('/open-apis/im/v1/chats')
    expect(createCall.query).toEqual({
      set_bot_manager: true,
      user_id_type: 'union_id',
      uuid: 'idem-uuid-1'
    })
    expect(createCall.body).toEqual({
      chat_mode: 'group',
      group_message_type: 'thread',
      chat_type: 'private',
      name: '[Cowoo] demo',
      owner_id: 'on_owner_1',
      user_id_list: ['on_owner_1'],
      bot_id_list: ['cli_bot_01', 'cli_bot_02', 'cli_bot_03', 'cli_bot_04', 'cli_bot_05']
    })

    // Remaining 9 extra bots (06..14) must be invited in batches of 5 and 4 with succeed_type=1.
    expect(requests.slice(1)).toHaveLength(2)
    expect(requests[1]?.query).toEqual({ member_id_type: 'app_id', succeed_type: 1 })
    expect(requests[1]?.body).toEqual({
      id_list: ['cli_bot_06', 'cli_bot_07', 'cli_bot_08', 'cli_bot_09', 'cli_bot_10']
    })
    expect(requests[2]?.body).toEqual({
      id_list: ['cli_bot_11', 'cli_bot_12', 'cli_bot_13', 'cli_bot_14']
    })
  })

  it('supports open_id fallback when creating a Feishu group without union_id', async () => {
    let capturedQuery: Record<string, unknown> | undefined
    let capturedBody: Record<string, unknown> | undefined
    const transport: FeishuApiTransport = {
      requestJson: vi.fn(async (_creds, opts) => {
        capturedQuery = opts.query as Record<string, unknown>
        capturedBody = opts.body as Record<string, unknown>
        return { code: 0, data: { chat_id: 'oc_open_id_group' } } as never
      }),
      uploadFormData: vi.fn(async () => ({ code: 0, data: {} }) as never),
      downloadBinary: vi.fn(async () => ({ bytes: new Uint8Array() }))
    }

    const created = await createFeishuChannel(transport, CREDS, {
      name: '[Cowoo] fallback',
      chatMode: 'thread',
      ownerId: 'ou_owner_only',
      ownerIdType: 'open_id',
      botAppIds: [],
      idempotencyKey: 'idem-open-id-1'
    })

    expect(created.externalChatId).toBe('oc_open_id_group')
    expect(capturedQuery).toEqual({
      set_bot_manager: true,
      user_id_type: 'open_id',
      uuid: 'idem-open-id-1'
    })
    expect(capturedBody).toEqual({
      chat_mode: 'group',
      group_message_type: 'thread',
      chat_type: 'private',
      name: '[Cowoo] fallback',
      owner_id: 'ou_owner_only',
      user_id_list: ['ou_owner_only']
    })
  })

  it('invites standalone bot batches gracefully without throwing on invalid_id_list', async () => {
    const transport: FeishuApiTransport = {
      requestJson: vi.fn(async () => ({
        code: 0,
        data: { invalid_id_list: ['cli_unpublished'], not_existed_id_list: [] }
      })) as never,
      uploadFormData: vi.fn(async () => ({ code: 0, data: {} }) as never),
      downloadBinary: vi.fn(async () => ({ bytes: new Uint8Array() }))
    }

    const res = await inviteFeishuBots(
      transport,
      CREDS,
      'oc_chat_1',
      ['cli_good', 'cli_unpublished'],
      1
    )
    expect(res).toEqual({
      invitedAppIds: ['cli_good'],
      skippedAppIds: ['cli_unpublished'],
      capReached: false
    })
  })

  it('removes other Agent Bots FIRST in chunks of <=5 and removes creating Bot LAST', async () => {
    const deleteBatches: string[][] = []
    const transport: FeishuApiTransport = {
      requestJson: vi.fn(async (_creds, opts) => {
        expect(opts.method).toBe('DELETE')
        expect(opts.path).toBe('/open-apis/im/v1/chats/oc_chat_leave/members')
        expect(opts.query).toEqual({ member_id_type: 'app_id' })
        deleteBatches.push((opts.body as { id_list: string[] }).id_list)
        return { code: 0, data: {} } as never
      }),
      uploadFormData: vi.fn(async () => ({ code: 0, data: {} }) as never),
      downloadBinary: vi.fn(async () => ({ bytes: new Uint8Array() }))
    }

    const result = await removeFeishuBots(
      transport,
      CREDS,
      'oc_chat_leave',
      ['cli_a1', 'cli_a2', 'cli_a3', 'cli_a4', 'cli_a5', 'cli_a6', 'cli_creator_bot'],
      'cli_creator_bot'
    )

    expect(deleteBatches).toEqual([
      ['cli_a1', 'cli_a2', 'cli_a3', 'cli_a4', 'cli_a5'],
      ['cli_a6'],
      ['cli_creator_bot']
    ])
    expect(result.removedAppIds).toEqual([
      'cli_a1',
      'cli_a2',
      'cli_a3',
      'cli_a4',
      'cli_a5',
      'cli_a6',
      'cli_creator_bot'
    ])
    expect(result.failedAppIds).toEqual([])
  })
})
