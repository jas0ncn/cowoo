import type { DatabaseSync } from 'node:sqlite'
import { ConnectorBindingRepository } from '../connectors/connector-binding-repository.js'

export function chiefGroupBindings(db: DatabaseSync, projectId: string, threadId: string) {
  const bindings = new ConnectorBindingRepository(db)
  const threadBinding = bindings.getThreadBinding('feishu', threadId)
  const projectBinding = bindings.getProjectBinding('feishu', projectId)
  const topic = bindings.getThreadLinkByThreadId('feishu', threadId)
  const linked =
    topic && projectBinding?.externalChatId === topic.externalChatId ? projectBinding : null
  return [threadBinding, linked].flatMap((binding) =>
    binding
      ? [
          {
            bindingId: binding.id,
            name: binding.groupName,
            status: binding.status,
            chatId: binding.externalChatId,
            botId: binding.creatingBotId,
            rootMessageId: binding.scope === 'project' ? topic?.rootMessageId : undefined,
            updatedAt: binding.updatedAt
          }
        ]
      : []
  )
}

export type ChiefGroupRoute = ReturnType<typeof chiefGroupBindings>[number]
