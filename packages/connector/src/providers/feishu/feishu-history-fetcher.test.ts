import { describe, expect, it, vi } from 'vitest'
import { type FeishuApiTransport } from './feishu-http-client.js'
import { listFeishuChannelMessages } from './feishu-history-fetcher.js'
import { fetchFeishuMessageContent } from './feishu-message-fetcher.js'
import {
  buildFeishuRequestedScopes,
  FEISHU_OPTIONAL_TENANT_SCOPES,
  FEISHU_REQUIRED_TENANT_SCOPES
} from './feishu-scopes.js'

const credentials = { appId: 'cli_test', appSecret: 'fake', domain: 'feishu' } as const

describe('Feishu group history', () => {
  it('requests the tenant history scope without making it a required scope', () => {
    expect(buildFeishuRequestedScopes()).toContain('im:message.group_msg')
    expect(buildFeishuRequestedScopes()).not.toContain('im:message.group_msg:get_as_user')
    expect(FEISHU_OPTIONAL_TENANT_SCOPES).toContain('im:message.group_msg')
    expect(FEISHU_REQUIRED_TENANT_SCOPES).not.toContain('im:message.group_msg')
  })

  it('lists a topic with paging and expands forwards within the group', async () => {
    const root = { message_id: 'om_forward', chat_id: 'oc_group', msg_type: 'merge_forward' }
    const requestJson = vi
      .fn()
      .mockResolvedValueOnce({
        code: 0,
        data: { items: [root], has_more: true, page_token: 'next' }
      })
      .mockResolvedValueOnce({
        code: 0,
        data: {
          items: [
            root,
            {
              message_id: 'om_child',
              msg_type: 'text',
              sender: { sender_type: 'user', sender_name: 'Rui' },
              body: { content: '{"text":"Prior message"}' }
            }
          ]
        }
      })
    const transport = { requestJson } as unknown as FeishuApiTransport
    const result = await listFeishuChannelMessages(transport, credentials, {
      chatId: 'oc_group',
      threadId: 'omt_topic',
      limit: 99,
      cursor: 'current'
    })
    expect(requestJson).toHaveBeenNthCalledWith(
      1,
      credentials,
      expect.objectContaining({
        query: expect.objectContaining({
          page_size: 50,
          page_token: 'current',
          with_sender_name: true,
          container_id_type: 'thread',
          container_id: 'omt_topic'
        })
      })
    )
    expect(result).toMatchObject({
      ok: true,
      nextCursor: 'next',
      messages: [{ chatId: 'oc_group', text: expect.stringContaining('**Rui**: Prior message') }]
    })
  })

  it.each([
    [99991672, { status: 'permission_missing', missingScope: 'im:message.group_msg' }],
    [230073, { status: 'restricted', code: 230073, reason: 'pre_join_history_disabled' }],
    [231203, { status: 'restricted', code: 231203, reason: 'confidential_group' }],
    [230027, { status: 'restricted', code: 230027, reason: 'external_group_restricted' }]
  ])('maps Feishu error %i without leaking the server response', async (code, result) => {
    const requestJson = vi.fn().mockResolvedValueOnce({ code, msg: 'Raw API error' })
    const transport = { requestJson } as unknown as FeishuApiTransport
    expect(
      await listFeishuChannelMessages(transport, credentials, { chatId: 'oc_group', limit: 20 })
    ).toEqual({ ok: false, ...result })
    expect(requestJson).toHaveBeenCalledWith(
      credentials,
      expect.objectContaining({
        query: expect.objectContaining({ container_id_type: 'chat', container_id: 'oc_group' })
      })
    )
  })

  it('drops a cross-chat message before resolving sender information', async () => {
    const requestJson = vi.fn().mockResolvedValueOnce({
      code: 0,
      data: {
        items: [
          {
            message_id: 'om_other',
            chat_id: 'oc_other',
            sender: { id: 'ou_user', sender_type: 'user' }
          }
        ]
      }
    })
    const transport = { requestJson } as unknown as FeishuApiTransport
    expect(
      await fetchFeishuMessageContent(transport, credentials, 'om_other', {
        expectedChatId: 'oc_group'
      })
    ).toBeNull()
    expect(requestJson).toHaveBeenCalledTimes(1)
  })
})
