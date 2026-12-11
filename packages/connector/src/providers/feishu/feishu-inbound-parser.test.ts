import { describe, expect, it } from 'vitest'
import {
  normalizeFeishuMessageEvent,
  parseFeishuMessageContent,
  unwrapParagraphWrappedText
} from './feishu-inbound-parser.js'

describe('feishu-inbound-parser', () => {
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

  it('normalizes parent_id, messageType, unwrapped text, whole-token mention stripping, and merge_forward', () => {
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

    // Stripping @_user_1 must not corrupt @_user_10.
    const multiMentionEvent = normalizeFeishuMessageEvent('bot_1', {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_u1', union_id: 'on_u1' } },
      message: {
        message_id: 'om_m10',
        chat_id: 'oc_group_1',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 @_user_10 please check' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'ou_bot' }, name: 'Bot' }],
        create_time: '1700000001000'
      }
    })
    expect(multiMentionEvent?.text).toBe('@_user_10 please check')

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
})
