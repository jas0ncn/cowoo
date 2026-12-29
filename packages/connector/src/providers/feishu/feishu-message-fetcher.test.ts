import { describe, expect, it, vi } from 'vitest'
import type { BotCredentials } from '../../connector-provider-adapter.js'
import { FeishuApiError, type FeishuApiTransport } from './feishu-http-client.js'
import {
  fetchFeishuMessageContent,
  MAX_MERGE_FORWARD_DEPTH,
  MAX_MERGE_FORWARD_ITEMS,
  replaceFeishuMentionPlaceholders
} from './feishu-message-fetcher.js'
import { FeishuConnectorProvider } from './feishu-provider.js'

const CREDS: BotCredentials = {
  appId: 'cli_test',
  appSecret: 'sec_test',
  domain: 'feishu'
}

describe('feishu-message-fetcher', () => {
  it('preserves the shared group on a fetched parent without changing the history scope', async () => {
    const item = {
      message_id: 'om_card',
      chat_id: 'oc_dm',
      msg_type: 'share_chat',
      body: { content: JSON.stringify({ chat_id: 'oc_shared' }) }
    }
    const transport = {
      requestJson: async () => ({ code: 0, data: { items: [item] } })
    } as unknown as FeishuApiTransport
    const parent = await fetchFeishuMessageContent(transport, CREDS, item.message_id, {
      expectedChatId: 'oc_dm'
    })
    expect(parent).toMatchObject({
      chatId: 'oc_dm',
      sharedChatId: 'oc_shared',
      text: '[Shared chat] (chat_id: oc_shared)'
    })
  })

  it('requests with_sender_name=true, builds candidateMessageIds, and uses server sender_name without contact API', async () => {
    const requestJson = vi.fn(
      async (
        _creds: BotCredentials,
        opts: { path: string; query?: Record<string, string | number | boolean | undefined> }
      ) => {
        if (opts.path === '/open-apis/im/v1/messages/om_merge_root') {
          expect(opts.query).toEqual({ user_id_type: 'open_id', with_sender_name: 'true' })
          return {
            code: 0,
            data: {
              items: [
                {
                  message_id: 'om_merge_root',
                  msg_type: 'merge_forward',
                  create_time: '1700000005000',
                  body: { content: 'Merged and Forwarded Message' },
                  sender: {
                    id: 'ou_owner',
                    id_type: 'open_id',
                    sender_type: 'user',
                    sender_name: 'George'
                  }
                },
                {
                  message_id: 'om_c2',
                  upper_message_id: 'om_merge_root',
                  msg_type: 'text',
                  create_time: '1700000002000',
                  body: { content: JSON.stringify({ text: '<p>第二条消息</p>' }) },
                  sender: { id: 'ou_bob_123456', id_type: 'open_id', sender_type: 'user' }
                },
                {
                  message_id: 'om_c1',
                  upper_message_id: 'om_merge_root',
                  msg_type: 'text',
                  create_time: '1700000001000',
                  body: { content: JSON.stringify({ text: '第一条消息' }) },
                  sender: {
                    id: 'ou_alice',
                    id_type: 'open_id',
                    sender_type: 'user',
                    sender_name: 'Alice'
                  }
                },
                {
                  message_id: 'om_c3',
                  upper_message_id: 'om_merge_root',
                  msg_type: 'image',
                  create_time: '1700000003000',
                  body: { content: JSON.stringify({ image_key: 'img_v3_child' }) },
                  sender: {
                    id: 'ou_alice',
                    id_type: 'open_id',
                    sender_type: 'user',
                    sender_name: 'Alice'
                  }
                }
              ]
            }
          }
        }
        return { code: 41050, msg: 'user out of scope' }
      }
    )

    const onIdentityLearned = vi.fn()
    const onContactApiError = vi.fn()
    const transport = { requestJson } as unknown as FeishuApiTransport
    const resolved = await fetchFeishuMessageContent(transport, CREDS, 'om_merge_root', {
      onIdentityLearned,
      onContactApiError
    })

    expect(resolved).not.toBeNull()
    expect(resolved!.messageType).toBe('merge_forward')
    expect(resolved!.senderLabel).toBe('George')
    expect(resolved!.senderIsFallback).toBe(false)
    expect(onIdentityLearned).toHaveBeenCalledWith('ou_owner', 'George')
    expect(onIdentityLearned).toHaveBeenCalledWith('ou_alice', 'Alice')
    expect(onContactApiError).toHaveBeenCalledWith('ou_bob_123456', 41050)
    // Contact API was NOT called for Alice or George because sender_name was provided.
    expect(requestJson).toHaveBeenCalledTimes(2)

    const idx1 = resolved!.text.indexOf('- **Alice**: 第一条消息')
    const idx2 = resolved!.text.indexOf('- **User (ou_bob_123…)**: 第二条消息')
    const idx3 = resolved!.text.indexOf('- **Alice**: [Image]')
    expect(idx1).toBeGreaterThan(-1)
    expect(idx2).toBeGreaterThan(idx1)
    expect(idx3).toBeGreaterThan(idx2)
    expect(resolved!.attachments).toEqual([
      {
        kind: 'image',
        fileKey: 'img_v3_child',
        sourceMessageId: 'om_c3',
        candidateMessageIds: ['om_merge_root', 'om_c3']
      }
    ])
  })

  it('builds nested merge_forward tree strictly in memory without extra API calls and tracks ancestors', async () => {
    const requestJson = vi.fn(async (_creds: BotCredentials, opts: { path: string }) => {
      if (opts.path === '/open-apis/im/v1/messages/om_nested_root') {
        return {
          code: 0,
          data: {
            items: [
              { message_id: 'om_nested_root', msg_type: 'merge_forward', create_time: '1000' },
              {
                message_id: 'om_mid_1',
                upper_message_id: 'om_nested_root',
                msg_type: 'merge_forward',
                create_time: '1001'
              },
              {
                message_id: 'om_leaf_img',
                upper_message_id: 'om_mid_1',
                msg_type: 'image',
                create_time: '1002',
                body: { content: JSON.stringify({ image_key: 'img_nested' }) },
                sender: { sender_type: 'app', sender_name: 'Release Bot' }
              },
              {
                message_id: 'om_orphan_nested',
                upper_message_id: 'om_nested_root',
                msg_type: 'merge_forward',
                create_time: '1003'
              }
            ]
          }
        }
      }
      if (opts.path === '/open-apis/im/v1/messages/om_deep_0') {
        const items = [
          { message_id: 'om_deep_0', msg_type: 'merge_forward', create_time: '1000' },
          ...Array.from({ length: MAX_MERGE_FORWARD_DEPTH + 1 }, (_, i) => ({
            message_id: `om_deep_${i + 1}`,
            upper_message_id: `om_deep_${i}`,
            msg_type: 'merge_forward',
            create_time: String(1001 + i)
          }))
        ]
        return { code: 0, data: { items } }
      }
      if (opts.path === '/open-apis/im/v1/messages/om_huge') {
        const items = [
          { message_id: 'om_huge', msg_type: 'merge_forward', create_time: '1000' },
          ...Array.from({ length: MAX_MERGE_FORWARD_ITEMS + 5 }, (_, i) => ({
            message_id: `om_item_${i}`,
            upper_message_id: 'om_huge',
            msg_type: 'text',
            create_time: String(2000 + i),
            body: { content: JSON.stringify({ text: `msg ${i}` }) },
            sender: { sender_type: 'app' }
          }))
        ]
        return { code: 0, data: { items } }
      }
      throw new Error(`Unexpected API call: ${opts.path}`)
    })

    const transport = { requestJson } as unknown as FeishuApiTransport

    const nested = await fetchFeishuMessageContent(transport, CREDS, 'om_nested_root')
    // Single API call only — never fetches om_orphan_nested via API.
    expect(requestJson).toHaveBeenCalledTimes(1)
    expect(nested?.text).toContain('- **Release Bot**: [Image]')
    expect(nested?.text).toContain('[Nested merged forward unavailable]')
    expect(nested?.attachments).toEqual([
      {
        kind: 'image',
        fileKey: 'img_nested',
        sourceMessageId: 'om_leaf_img',
        candidateMessageIds: ['om_nested_root', 'om_leaf_img', 'om_mid_1']
      }
    ])

    const deep = await fetchFeishuMessageContent(transport, CREDS, 'om_deep_0')
    expect(deep?.text).toContain('max depth reached')
    expect(deep?.text).toContain(`depth ${MAX_MERGE_FORWARD_DEPTH}`)

    const huge = await fetchFeishuMessageContent(transport, CREDS, 'om_huge')
    expect(huge?.text).toContain(`limit ${MAX_MERGE_FORWARD_ITEMS} items`)
    expect(huge?.text).toContain(`msg ${MAX_MERGE_FORWARD_ITEMS - 1}`)
    expect(huge?.text).not.toContain(`msg ${MAX_MERGE_FORWARD_ITEMS}`)
  })

  it('replaces @_user_1 and @_user_10 in a single whole-token pass without prefix corruption', () => {
    expect(
      replaceFeishuMentionPlaceholders('@_user_1 @_user_10 @_user_2 @_user_99', [
        { key: '@_user_1', id: 'ou_1', id_type: 'open_id', name: 'Wei Shi' },
        { key: '@_user_2', id: 'ou_2', id_type: 'open_id', name: 'George' },
        { key: '@_user_10', id: 'ou_10', id_type: 'open_id', name: 'Lushan' }
      ])
    ).toBe('@Wei Shi @Lushan @George @_user_99')
  })

  it('falls back across candidateMessageIds only on 234003/234043 and fast-fails on permission errors', async () => {
    const paths: string[] = []
    const downloadBinary = vi.fn(async (_creds: BotCredentials, opts: { path: string }) => {
      paths.push(opts.path)
      if (opts.path.includes('om_root')) {
        throw new FeishuApiError('File not in msg', { code: 234003, httpStatus: 400 })
      }
      if (opts.path.includes('om_leaf')) {
        throw new FeishuApiError('Cross-chat denied', { code: 234043, httpStatus: 400 })
      }
      return {
        bytes: new Uint8Array([1, 2, 3]),
        contentType: 'image/png',
        fileName: 'chart.png'
      }
    })
    const provider = new FeishuConnectorProvider({
      downloadBinary
    } as unknown as FeishuApiTransport)

    const res = await provider.downloadResource(CREDS, {
      messageId: 'om_leaf',
      candidateMessageIds: ['om_root', 'om_leaf', 'om_mid'],
      fileKey: 'img_v3_1',
      type: 'image'
    })
    expect(paths).toEqual([
      '/open-apis/im/v1/messages/om_root/resources/img_v3_1',
      '/open-apis/im/v1/messages/om_leaf/resources/img_v3_1',
      '/open-apis/im/v1/messages/om_mid/resources/img_v3_1'
    ])
    expect(res.fileName).toBe('chart.png')

    // Fast-fail on 99991672 (no fallback to remaining candidates or /im/v1/images).
    paths.length = 0
    downloadBinary.mockImplementationOnce(
      async (_creds: BotCredentials, opts: { path: string }) => {
        paths.push(opts.path)
        throw new FeishuApiError('Missing scope', { code: 99991672, httpStatus: 403 })
      }
    )
    await expect(
      provider.downloadResource(CREDS, {
        messageId: 'om_leaf',
        candidateMessageIds: ['om_root', 'om_leaf'],
        fileKey: 'img_v3_denied',
        type: 'image'
      })
    ).rejects.toMatchObject({ code: 99991672, httpStatus: 403 })
    expect(paths).toEqual(['/open-apis/im/v1/messages/om_root/resources/img_v3_denied'])
  })

  it('fetches message mentions with bot app_id and user open_id metadata', async () => {
    const requestJson = vi.fn(
      async (_creds: BotCredentials, opts: { path: string; query?: Record<string, string> }) => {
        expect(opts.path).toBe('/open-apis/im/v1/messages/om_cross_app')
        expect(opts.query).toEqual({ user_id_type: 'open_id' })
        return {
          code: 0,
          data: {
            items: [
              {
                message_id: 'om_cross_app',
                mentions: [
                  { key: '@_user_1', id: 'cli_lead_bot', id_type: 'app_id', name: 'GeorgeMo' },
                  { key: '@_user_2', id: 'ou_alice_1', id_type: 'open_id', name: 'Alice' }
                ]
              }
            ]
          }
        }
      }
    )
    const provider = new FeishuConnectorProvider({
      requestJson
    } as unknown as FeishuApiTransport)

    const mentions = await provider.resolveMessageMentions(CREDS, 'om_cross_app')
    expect(mentions).toEqual([
      { key: '@_user_1', id: 'cli_lead_bot', idType: 'app_id', name: 'GeorgeMo' },
      { key: '@_user_2', id: 'ou_alice_1', idType: 'open_id', name: 'Alice' }
    ])
  })
})
