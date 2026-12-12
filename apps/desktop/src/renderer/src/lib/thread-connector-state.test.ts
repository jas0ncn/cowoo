import { ConnectorChannelBindingSchema } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { resolveThreadFeishuBinding } from './thread-connector-state'

const thread = { id: 'thread-1', projectId: 'project-1' }
const topic = ConnectorChannelBindingSchema.parse({
  id: 'topic-binding',
  provider: 'feishu',
  scope: 'project',
  projectId: thread.projectId,
  threadId: null,
  externalChatId: 'oc_topic',
  groupName: 'Project Topics',
  chatMode: 'thread',
  status: 'active',
  creatingBotId: 'chief-bot',
  warning: null,
  createdAt: 1,
  updatedAt: 1
})
const standalone = {
  ...topic,
  id: 'standalone-binding',
  scope: 'thread' as const,
  threadId: thread.id
}

describe('resolveThreadFeishuBinding', () => {
  it('keeps unlinked threads eligible for a standalone group even when the project has topics', () => {
    expect(resolveThreadFeishuBinding(undefined, thread)).toEqual({ kind: 'none' })
    expect(
      resolveThreadFeishuBinding({ bindings: [topic], topicLinkedThreadIds: [] }, thread)
    ).toEqual({ kind: 'none' })
  })

  it('resolves the standalone binding first and requires a matching project binding for a topic link', () => {
    expect(
      resolveThreadFeishuBinding({ bindings: [topic], topicLinkedThreadIds: [thread.id] }, thread)
    ).toEqual({ kind: 'topic', binding: topic })
    expect(
      resolveThreadFeishuBinding({ bindings: [], topicLinkedThreadIds: [thread.id] }, thread)
    ).toEqual({ kind: 'none' })
    expect(
      resolveThreadFeishuBinding(
        { bindings: [topic, standalone], topicLinkedThreadIds: [thread.id] },
        thread
      )
    ).toEqual({ kind: 'standalone', binding: standalone })
  })
})
