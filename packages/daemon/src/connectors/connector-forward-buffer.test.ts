import type { NormalizedInboundMessage } from '@cowoo/connector'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ConnectorForwardBuffer,
  DEFAULT_MEDIA_SEED_GRACE_MS,
  DEFAULT_MERGE_FORWARD_GRACE_MS,
  MAX_MERGED_MEDIA_SEEDS,
  type InboundDispatchBatch
} from './connector-forward-buffer.js'

function makeMsg(overrides: Partial<NormalizedInboundMessage> = {}): NormalizedInboundMessage {
  return {
    provider: 'feishu',
    receivingBotId: 'bot_1',
    messageId: `om_${Math.random().toString(36).slice(2, 8)}`,
    chatId: 'oc_chat_1',
    chatType: 'p2p',
    messageType: 'text',
    senderType: 'user',
    senderOpenId: 'ou_owner',
    senderUnionId: 'on_owner',
    text: '',
    rawText: '',
    mentions: [],
    attachments: [],
    createTimeMs: 1_700_000_000_000,
    ...overrides
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('connector-forward-buffer', () => {
  it('keeps shared cards separate from adjacent cards and media and flushes in order', () => {
    vi.useFakeTimers()
    const onFlush = vi.fn()
    const buffer = new ConnectorForwardBuffer({ onFlush })
    const image = makeMsg({
      messageType: 'image',
      attachments: [{ kind: 'image', fileKey: 'img' }]
    })
    const card = makeMsg({
      messageType: 'share_chat',
      sharedChatId: 'oc_one',
      text: '[Shared chat] (chat_id: oc_one)'
    })
    const next = makeMsg({
      messageType: 'share_chat',
      sharedChatId: 'oc_two',
      text: '[Shared chat] (chat_id: oc_two)'
    })
    expect(buffer.ingest(image)).toEqual([])
    expect(buffer.ingest(card)).toMatchObject([
      { seedMessages: [image], mergedWithFollowup: false }
    ])
    expect(buffer.ingest(next)).toMatchObject([{ seedMessages: [card], mergedWithFollowup: false }])
    expect(buffer.ingest(makeMsg({ ...image, messageId: 'om_next_image' }))).toMatchObject([
      { seedMessages: [next], mergedWithFollowup: false }
    ])
    buffer.dispose()
    vi.runAllTimers()
    expect(onFlush).not.toHaveBeenCalled()
  })

  it('dispatches plain text and slash commands at 0ms while buffering merge_forward (2000ms) and media (1200ms)', () => {
    vi.useFakeTimers()
    const flushed: InboundDispatchBatch[] = []
    const buffer = new ConnectorForwardBuffer({
      onFlush: (_anchor, batch) => flushed.push(batch)
    })

    // Plain text -> 0ms immediate dispatch.
    const textDispatches = buffer.ingest(makeMsg({ messageId: 'om_t1', text: 'hello' }))
    expect(textDispatches).toHaveLength(1)
    expect(textDispatches[0]?.mergedWithFollowup).toBe(false)

    // merge_forward -> buffered for 2000ms.
    expect(buffer.ingest(makeMsg({ messageId: 'om_mf_1', messageType: 'merge_forward' }))).toEqual(
      []
    )
    vi.advanceTimersByTime(DEFAULT_MERGE_FORWARD_GRACE_MS - 1)
    expect(flushed).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(flushed).toHaveLength(1)
    expect(flushed[0]?.primaryMessage.messageId).toBe('om_mf_1')
    expect(flushed[0]?.mergedWithFollowup).toBe(false)

    // Pure image -> buffered for 1200ms.
    expect(
      buffer.ingest(
        makeMsg({
          messageId: 'om_img_1',
          messageType: 'image',
          attachments: [{ kind: 'image', fileKey: 'img_1', sourceMessageId: 'om_img_1' }]
        })
      )
    ).toEqual([])
    vi.advanceTimersByTime(DEFAULT_MEDIA_SEED_GRACE_MS - 1)
    expect(flushed).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(flushed).toHaveLength(2)
    expect(flushed[1]?.primaryMessage.messageId).toBe('om_img_1')

    buffer.dispose()
  })

  it('merges merge_forward + immediate follow-up into one batch and cancels flush timer', () => {
    vi.useFakeTimers()
    const flushed: InboundDispatchBatch[] = []
    const buffer = new ConnectorForwardBuffer({
      onFlush: (_anchor, batch) => flushed.push(batch)
    })

    expect(buffer.ingest(makeMsg({ messageId: 'om_mf_1', messageType: 'merge_forward' }))).toEqual(
      []
    )
    vi.advanceTimersByTime(800)

    const merged = buffer.ingest(
      makeMsg({ messageId: 'om_reply_1', parentId: 'om_mf_1', text: '这都讲了啥' })
    )
    expect(merged).toHaveLength(1)
    expect(merged[0]?.mergedWithFollowup).toBe(true)
    expect(merged[0]?.primaryMessage.messageId).toBe('om_reply_1')
    expect(merged[0]?.seedMessages.map((s) => s.messageId)).toEqual(['om_mf_1'])

    // Timer was cancelled — no duplicate flush after window expires.
    vi.advanceTimersByTime(5_000)
    expect(flushed).toHaveLength(0)
    buffer.dispose()
  })

  it('appends up to 5 media seeds from the same sender and FIFO-drains on the 6th', () => {
    vi.useFakeTimers()
    const flushed: InboundDispatchBatch[] = []
    const buffer = new ConnectorForwardBuffer({
      onFlush: (_anchor, batch) => flushed.push(batch)
    })

    for (let i = 1; i <= MAX_MERGED_MEDIA_SEEDS; i += 1) {
      const res = buffer.ingest(
        makeMsg({
          messageId: `om_img_${i}`,
          messageType: 'image',
          attachments: [{ kind: 'image', fileKey: `img_${i}`, sourceMessageId: `om_img_${i}` }]
        })
      )
      expect(res).toEqual([])
      vi.advanceTimersByTime(400)
    }

    // 6th image drains the first 5 in FIFO order and starts a new seed.
    const sixth = buffer.ingest(
      makeMsg({
        messageId: 'om_img_6',
        messageType: 'image',
        attachments: [{ kind: 'image', fileKey: 'img_6', sourceMessageId: 'om_img_6' }]
      })
    )
    expect(sixth).toHaveLength(1)
    expect(sixth[0]?.seedMessages).toHaveLength(MAX_MERGED_MEDIA_SEEDS)
    expect(sixth[0]?.mergedWithFollowup).toBe(false)

    // Follow-up text merges with the 6th image.
    const follow = buffer.ingest(makeMsg({ messageId: 'om_q', text: 'compare these' }))
    expect(follow).toHaveLength(1)
    expect(follow[0]?.mergedWithFollowup).toBe(true)
    expect(follow[0]?.seedMessages.map((s) => s.messageId)).toEqual(['om_img_6'])
    expect(flushed).toHaveLength(0)
    buffer.dispose()
  })

  it('strictly FIFO-drains pending seeds on slash commands, replies to other messages, and different senders', () => {
    vi.useFakeTimers()
    const flushed: InboundDispatchBatch[] = []
    const buffer = new ConnectorForwardBuffer({
      onFlush: (_anchor, batch) => flushed.push(batch)
    })

    // 1. Slash command drains buffered seed first without merging.
    buffer.ingest(makeMsg({ messageId: 'om_mf_a', messageType: 'merge_forward' }))
    const slashOut = buffer.ingest(makeMsg({ messageId: 'om_cmd', text: '/status' }), {
      isSlashCommand: true
    })
    expect(slashOut.map((b) => [b.primaryMessage.messageId, b.mergedWithFollowup])).toEqual([
      ['om_mf_a', false],
      ['om_cmd', false]
    ])

    // 2. Reply quoting an older unrelated message drains buffered seed first without merging.
    buffer.ingest(makeMsg({ messageId: 'om_mf_b', messageType: 'merge_forward' }))
    const otherQuoteOut = buffer.ingest(
      makeMsg({ messageId: 'om_reply_old', parentId: 'om_ancient', text: 'about ancient msg' })
    )
    expect(otherQuoteOut.map((b) => [b.primaryMessage.messageId, b.mergedWithFollowup])).toEqual([
      ['om_mf_b', false],
      ['om_reply_old', false]
    ])

    // 3. Different sender drains buffered seed first so it never overtakes.
    buffer.ingest(makeMsg({ messageId: 'om_mf_c', messageType: 'merge_forward' }))
    const otherSenderOut = buffer.ingest(
      makeMsg({
        messageId: 'om_other_user',
        senderOpenId: 'ou_other',
        senderUnionId: 'on_other',
        text: 'unrelated message'
      })
    )
    expect(otherSenderOut.map((b) => [b.primaryMessage.messageId, b.mergedWithFollowup])).toEqual([
      ['om_mf_c', false],
      ['om_other_user', false]
    ])

    // 4. dispose() cancels remaining pending timers cleanly.
    buffer.ingest(makeMsg({ messageId: 'om_mf_d', messageType: 'merge_forward' }))
    expect(buffer.pendingCount).toBe(1)
    buffer.dispose()
    expect(buffer.pendingCount).toBe(0)
    vi.advanceTimersByTime(10_000)
    expect(flushed).toHaveLength(0)
  })
})
