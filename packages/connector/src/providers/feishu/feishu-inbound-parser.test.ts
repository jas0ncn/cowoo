import { describe, expect, it } from 'vitest'
import {
  formatFeishuInboundMessageText,
  normalizeFeishuMessageEvent,
  parseFeishuMessageContent,
  unwrapParagraphWrappedText
} from './feishu-inbound-parser.js'

const BOT_OPEN_ID = 'ou_receiving_bot'
const botMention = { key: '@_user_1', id: { open_id: BOT_OPEN_ID }, name: 'Agent Bot' }
const personMention = { key: '@_user_10', id: { open_id: 'ou_person' }, name: '陈劲宇' }

function normalizeBody(
  messageType: string,
  content: object,
  mentions: (typeof botMention | { key: string; name?: string })[],
  botOpenId: string | null = BOT_OPEN_ID
) {
  return normalizeFeishuMessageEvent(
    'bot_1',
    {
      message: {
        message_id: 'om_message',
        chat_id: 'oc_dm',
        chat_type: 'p2p',
        message_type: messageType,
        content: JSON.stringify(content),
        mentions
      }
    },
    botOpenId
  )
}

describe('feishu-inbound-parser', () => {
  it('keeps the shared group ID separate from the receiving conversation', () => {
    const card = normalizeFeishuMessageEvent('bot_1', {
      message: {
        message_id: 'om_card',
        chat_id: 'oc_dm',
        chat_type: 'p2p',
        message_type: 'share_chat',
        content: JSON.stringify({ chat_id: ' oc_shared ' })
      }
    })
    expect(card).toMatchObject({
      chatId: 'oc_dm',
      sharedChatId: 'oc_shared',
      text: '[Shared chat] (chat_id: oc_shared)',
      attachments: []
    })
  })

  it.each(['', '{', 'null', '{}', '{"chat_id":42}', '{"chat_id":" "}'])(
    'uses a safe placeholder for an invalid group card (%s)',
    (content) => {
      expect(parseFeishuMessageContent('share_chat', content)).toEqual({
        rawText: '[Shared chat]',
        attachments: []
      })
    }
  )

  it('strictly unwraps paragraph-wrapped text without altering HTML discussions', () => {
    expect(unwrapParagraphWrappedText('<p>你能读到这里的消息吗</p>')).toBe('你能读到这里的消息吗')
    expect(unwrapParagraphWrappedText('<p>First line</p><p>Second<br/>line</p>')).toBe(
      'First line\nSecond\nline'
    )
    expect(
      unwrapParagraphWrappedText(
        '<p><a href="https://example.com">Docs</a> &amp; <at user_id="ou_1">@Lead</at></p>'
      )
    ).toBe('[Docs](https://example.com) & @Lead')
    expect(unwrapParagraphWrappedText('<p>&lt;div&gt;escaped&lt;/div&gt;</p>')).toBe(
      '<div>escaped</div>'
    )

    // Non-paragraph-wrapped HTML discussions and code snippets remain untouched verbatim.
    expect(unwrapParagraphWrappedText('把 <p> 改成 <div>')).toBe('把 <p> 改成 <div>')
    expect(unwrapParagraphWrappedText('把 <p>foo</p> 改成 <div>foo</div>')).toBe(
      '把 <p>foo</p> 改成 <div>foo</div>'
    )
    expect(unwrapParagraphWrappedText('Check `<p>raw</p>` in `Array<string>`')).toBe(
      'Check `<p>raw</p>` in `Array<string>`'
    )
    expect(unwrapParagraphWrappedText('<p>See:</p>\n```html\n<p>keep</p>\n```')).toBe(
      '<p>See:</p>\n```html\n<p>keep</p>\n```'
    )
  })

  it('normalizes parent_id, messageType, unwrapped text, and merge_forward', () => {
    const replyEvent = normalizeFeishuMessageEvent('bot_1', {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_u1', union_id: 'on_u1' } },
      message: {
        message_id: 'om_reply_1',
        parent_id: 'om_merge_1',
        chat_id: 'oc_dm_1',
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text: '<p>你能读到这里的消息吗</p>' }),
        create_time: '1700000001000'
      }
    })

    expect(replyEvent).toMatchObject({
      messageId: 'om_reply_1',
      parentId: 'om_merge_1',
      messageType: 'text',
      text: '你能读到这里的消息吗'
    })

    const mergeEvent = normalizeFeishuMessageEvent('bot_1', {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_u1', union_id: 'on_u1' } },
      message: {
        message_id: 'om_merge_1',
        chat_id: 'oc_dm_1',
        chat_type: 'p2p',
        message_type: 'merge_forward',
        content: 'Merged and Forwarded Message',
        create_time: '1700000000000'
      }
    })

    expect(mergeEvent).toMatchObject({
      messageId: 'om_merge_1',
      messageType: 'merge_forward',
      text: '',
      attachments: []
    })
  })

  it.each([
    ['@_user_10 呢', [personMention], '@陈劲宇 呢'],
    ['@_user_1 /status', [botMention], '/status'],
    ['@_user_1', [botMention], ''],
    ['@_user_1 @_user_10呢', [botMention, personMention], '@陈劲宇呢'],
    [
      '@_user_1 @_user_10 @_all',
      [botMention, personMention, { key: '@_all', name: '所有人' }],
      '@陈劲宇 @所有人'
    ],
    ['@_all @_user_all', [], '@All @All'],
    [
      '@_user_1 @_user_100 @_user_10_suffix',
      [botMention, personMention],
      '@_user_100 @_user_10_suffix'
    ],
    [
      '@member.1 @memberX1 @_user_20',
      [{ key: '@member.1', name: 'Second Bot' }],
      '@Second Bot @memberX1 @_user_20'
    ]
  ])('resolves only the matching Feishu mention tokens in %s', (text, mentions, expected) => {
    expect(normalizeBody('text', { text }, mentions)).toMatchObject({
      text: expected,
      rawText: text
    })
  })

  it('keeps same-name mentions and preserves the bot mention when its identity is unavailable', () => {
    const sameName = { ...personMention, name: botMention.name }
    const body = { text: '@_user_1 @_user_10 @Agent Bot' }
    expect(normalizeBody('text', body, [botMention, sameName])).toMatchObject({
      text: '@Agent Bot @Agent Bot',
      mentions: [
        expect.objectContaining({ openId: BOT_OPEN_ID }),
        expect.objectContaining({ openId: 'ou_person' })
      ]
    })
    expect(normalizeBody('text', body, [botMention, sameName], null)?.text).toBe(
      '@Agent Bot @Agent Bot @Agent Bot'
    )
  })

  it('resolves post at nodes by ID or key and keeps code and attachments intact', () => {
    const content = {
      zh_cn: {
        content: [
          [{ tag: 'at', user_id: BOT_OPEN_ID, user_name: 'Agent Bot' }],
          [
            { tag: 'at', user_id: '@_user_10' },
            { tag: 'text', text: ' and ' },
            { tag: 'at', user_id: 'all' },
            { tag: 'text', text: ' ask @_user_20' }
          ],
          [{ tag: 'code_block', text: '@_user_1 @_user_10' }],
          [{ tag: 'img', image_key: 'img_example' }]
        ]
      }
    }
    const result = normalizeBody('post', content, [
      botMention,
      personMention,
      { key: '@_user_20', name: 'Another Person' }
    ])
    expect(result?.text).toBe('@陈劲宇 and @All ask @Another Person\n```\n@_user_1 @_user_10\n```')
    expect(result?.attachments).toEqual([
      { kind: 'image', fileKey: 'img_example', sourceMessageId: 'om_message' }
    ])
  })

  it('parses post rich text, code blocks, interactive cards, and tags attachments with sourceMessageId', () => {
    const post = parseFeishuMessageContent(
      'post',
      JSON.stringify({
        zh_cn: {
          title: '<p>Bug Report</p>',
          content: [
            [{ tag: 'text', text: '<p>See screenshot</p>' }],
            [{ tag: 'img', image_key: 'img_v3_abc' }],
            [{ tag: 'code_block', language: 'ts', text: 'const x = 1' }]
          ]
        }
      }),
      'om_child_99'
    )

    expect(post.rawText).toContain('Bug Report')
    expect(post.rawText).toContain('See screenshot')
    expect(post.rawText).toContain('```ts\nconst x = 1\n```')
    expect(post.attachments).toEqual([
      { kind: 'image', fileKey: 'img_v3_abc', sourceMessageId: 'om_child_99' }
    ])

    const card = parseFeishuMessageContent(
      'interactive',
      JSON.stringify({
        header: { title: { tag: 'plain_text', content: 'Lead' } },
        elements: [{ tag: 'markdown', content: 'Build succeeded.' }]
      })
    )
    expect(card.rawText).toBe('Lead\nBuild succeeded.')
  })

  it('formats bound-group text and post mentions identically regardless of receiving bot', () => {
    const chiefMention = { key: '@_user_1', id: { open_id: 'ou_chief' }, name: 'Cowoo Bot' }
    const leadMention = { key: '@_user_2', id: { open_id: 'ou_lead_bot' }, name: 'GeorgeMo' }
    const qaMention = { key: '@_user_3', id: { open_id: 'ou_qa_bot' }, name: 'QA Helper' }
    const options = {
      stripOpenIds: new Set(['ou_chief']),
      replaceByOpenId: new Map([
        ['ou_lead_bot', '<mention>@Lead</mention>'],
        ['ou_qa_bot', '<mention>@QA</mention>']
      ])
    }

    const textPayload = { text: '@_user_1 @_user_2 @_user_3 @_user_10 check this' }
    const textMentions = [chiefMention, leadMention, qaMention, personMention]
    const fromChief = normalizeBody('text', textPayload, textMentions, 'ou_chief')!
    const fromLead = normalizeBody('text', textPayload, textMentions, 'ou_lead_bot')!
    expect(formatFeishuInboundMessageText(fromChief, options)).toBe(
      '<mention>@Lead</mention> <mention>@QA</mention> @陈劲宇 check this'
    )
    expect(formatFeishuInboundMessageText(fromLead, options)).toBe(
      '<mention>@Lead</mention> <mention>@QA</mention> @陈劲宇 check this'
    )

    const postPayload = {
      zh_cn: {
        content: [
          [
            { tag: 'at', user_id: 'ou_chief', user_name: 'Cowoo Bot' },
            { tag: 'text', text: ' ' },
            { tag: 'at', user_id: 'ou_lead_bot', user_name: 'GeorgeMo' },
            { tag: 'text', text: ' ' },
            { tag: 'at', user_id: '@_user_3' },
            { tag: 'text', text: ' and ' },
            { tag: 'at', user_id: 'ou_person', user_name: '陈劲宇' },
            { tag: 'text', text: ' check @_user_2' }
          ],
          [{ tag: 'code_block', text: '@_user_2 stays literal' }]
        ]
      }
    }
    const postFromChief = normalizeBody('post', postPayload, textMentions, 'ou_chief')!
    const postFromLead = normalizeBody('post', postPayload, textMentions, 'ou_lead_bot')!
    const expectedPost =
      '<mention>@Lead</mention> <mention>@QA</mention> and @陈劲宇 check <mention>@Lead</mention>\n```\n@_user_2 stays literal\n```'
    expect(formatFeishuInboundMessageText(postFromChief, options)).toBe(expectedPost)
    expect(formatFeishuInboundMessageText(postFromLead, options)).toBe(expectedPost)

    // Post at nodes with open_id are harvested into mentions even when event.mentions is omitted.
    const postWithoutMentions = normalizeBody(
      'post',
      {
        zh_cn: {
          content: [
            [
              { tag: 'at', user_id: 'ou_lead_bot', user_name: 'GeorgeMo' },
              { tag: 'text', text: ' take a look' }
            ]
          ]
        }
      },
      [],
      'ou_chief'
    )!
    expect(postWithoutMentions.mentions).toEqual([
      { key: 'ou_lead_bot', openId: 'ou_lead_bot', name: 'GeorgeMo' }
    ])
    expect(formatFeishuInboundMessageText(postWithoutMentions, options)).toBe(
      '<mention>@Lead</mention> take a look'
    )

    // Preserves union_id and mentioned_type from Feishu events and supports key-based formatting.
    const withMeta = normalizeFeishuMessageEvent(
      'bot_1',
      {
        message: {
          message_id: 'om_meta',
          chat_id: 'oc_group',
          chat_type: 'group',
          message_type: 'text',
          content: JSON.stringify({ text: '@_user_1 @_user_2 @_user_3 hi' }),
          mentions: [
            {
              key: '@_user_1',
              id: { open_id: 'ou_chief_seen_by_other' },
              mentioned_type: 'bot',
              name: 'Cowoo Bot'
            },
            {
              key: '@_user_2',
              id: { open_id: 'ou_lead_seen_by_other' },
              mentioned_type: 'bot',
              name: 'GeorgeMo'
            },
            {
              key: '@_user_3',
              id: { open_id: 'ou_human', union_id: 'on_human' },
              mentioned_type: 'user',
              name: 'GeorgeMo'
            }
          ]
        }
      },
      'ou_self'
    )!
    expect(withMeta.mentions).toEqual([
      {
        key: '@_user_1',
        openId: 'ou_chief_seen_by_other',
        mentionedType: 'bot',
        name: 'Cowoo Bot'
      },
      {
        key: '@_user_2',
        openId: 'ou_lead_seen_by_other',
        mentionedType: 'bot',
        name: 'GeorgeMo'
      },
      {
        key: '@_user_3',
        openId: 'ou_human',
        unionId: 'on_human',
        mentionedType: 'user',
        name: 'GeorgeMo'
      }
    ])
    expect(
      formatFeishuInboundMessageText(withMeta, {
        stripKeys: new Set(['@_user_1']),
        replaceByKey: new Map([['@_user_2', '<mention>@Lead</mention>']])
      })
    ).toBe('<mention>@Lead</mention> @GeorgeMo hi')
  })
})
