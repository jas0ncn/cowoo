import { describe, expect, it, vi } from 'vitest'
import type { BotCredentials } from '../../connector-provider-adapter.js'
import type { FeishuApiTransport } from './feishu-http-client.js'
import { addFeishuMessageReaction, removeFeishuMessageReaction } from './feishu-reactions.js'

const CREDS: BotCredentials = {
  appId: 'cli_test_react',
  appSecret: 'sec_react_123',
  domain: 'feishu'
}

describe('feishu-reactions', () => {
  it('adds OneSecond for loading, DONE for done, parses reaction_id, and deletes reaction', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const transport: FeishuApiTransport = {
      requestJson: vi.fn(async (_creds, opts) => {
        calls.push({ method: opts.method, path: opts.path, body: opts.body })
        if (opts.method === 'POST') {
          return { code: 0, data: { reaction_id: `react_${calls.length}` } } as never
        }
        return { code: 0, data: {} } as never
      }),
      uploadFormData: vi.fn(async () => ({ code: 0, data: {} }) as never),
      downloadBinary: vi.fn(async () => ({ bytes: new Uint8Array() }))
    }

    const loadingRes = await addFeishuMessageReaction(transport, CREDS, 'om_msg_1', 'loading')
    expect(loadingRes).toEqual({ reactionId: 'react_1' })

    const doneRes = await addFeishuMessageReaction(transport, CREDS, 'om_msg_1', 'done')
    expect(doneRes).toEqual({ reactionId: 'react_2' })

    await removeFeishuMessageReaction(transport, CREDS, 'om_msg_1', 'react_1')

    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/open-apis/im/v1/messages/om_msg_1/reactions',
        body: { reaction_type: { emoji_type: 'OneSecond' } }
      },
      {
        method: 'POST',
        path: '/open-apis/im/v1/messages/om_msg_1/reactions',
        body: { reaction_type: { emoji_type: 'DONE' } }
      },
      {
        method: 'DELETE',
        path: '/open-apis/im/v1/messages/om_msg_1/reactions/react_1',
        body: undefined
      }
    ])
  })
})
