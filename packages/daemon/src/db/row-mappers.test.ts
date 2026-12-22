import { describe, expect, it } from 'vitest'
import { rowToMessage, type MessageRow } from './row-mappers.js'

function makeMessageRow(attachments: unknown[]): MessageRow {
  return {
    id: 'm1',
    thread_id: 't1',
    sender_type: 'user',
    sender_agent_id: null,
    target_agent_id: 'a1',
    content: '',
    attachments_json: JSON.stringify(attachments),
    steps_json: '[]',
    status: 'done',
    usage_json: null,
    created_at: 1000,
    completed_at: 1000
  }
}

describe('rowToMessage attachment normalization', () => {
  it('preserves folder, file, image, and legacy untyped image attachments', () => {
    const msg = rowToMessage(
      makeMessageRow([
        { id: 'img-legacy', name: 'shot.png', mimeType: 'image/png', size: 120 },
        { id: 'f1', kind: 'file', name: 'a.txt', mimeType: 'text/plain', size: 10, isText: true },
        {
          id: 'dir-1',
          kind: 'folder',
          name: 'crash-logs',
          path: '/Users/alice/Downloads/crash-logs',
          entryCount: 5,
          entryCountTruncated: false
        }
      ])
    )

    expect(msg.attachments).toHaveLength(3)
    expect(msg.attachments?.[0]?.kind).toBe('image')
    expect(msg.attachments?.[1]?.kind).toBe('file')
    expect(msg.attachments?.[2]).toMatchObject({
      id: 'dir-1',
      kind: 'folder',
      name: 'crash-logs',
      path: '/Users/alice/Downloads/crash-logs',
      entryCount: 5
    })
  })
})
