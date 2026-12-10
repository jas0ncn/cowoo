import type {
  BotCredentials,
  CreatedChannel,
  CreateChannelInput,
  InviteBotsResult,
  RemoveBotsResult
} from '../../connector-provider-adapter.js'
import { assertFeishuOk, type FeishuApiTransport } from './feishu-http-client.js'

export const FEISHU_MAX_BOTS_PER_GROUP = 15
export const FEISHU_BOT_INVITE_BATCH_SIZE = 5

interface CreateChatData {
  readonly chat_id?: string
}

interface ChatMembersMutationData {
  readonly invalid_id_list?: readonly string[]
  readonly not_existed_id_list?: readonly string[]
}

interface ChatMembersListData {
  readonly items?: ReadonlyArray<{
    readonly member_id?: string
    readonly member_id_type?: string
  }>
  readonly has_more?: boolean
  readonly page_token?: string
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export async function createFeishuChannel(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  input: CreateChannelInput
): Promise<CreatedChannel> {
  const uniqueExtraBots = [...new Set(input.botAppIds)].filter(
    (appId) => appId && appId !== credentials.appId
  )
  const maxExtraBots = Math.max(0, FEISHU_MAX_BOTS_PER_GROUP - 1)
  const capReached = uniqueExtraBots.length > maxExtraBots
  const cappedBots = uniqueExtraBots.slice(0, maxExtraBots)
  const overflowBots = uniqueExtraBots.slice(maxExtraBots)
  const initialBots = cappedBots.slice(0, FEISHU_BOT_INVITE_BATCH_SIZE)
  const remainingBots = cappedBots.slice(FEISHU_BOT_INVITE_BATCH_SIZE)

  const ownerIdType = input.ownerIdType ?? 'union_id'
  const createResp = await transport.requestJson<CreateChatData>(credentials, {
    method: 'POST',
    path: '/open-apis/im/v1/chats',
    query: {
      set_bot_manager: true,
      user_id_type: ownerIdType,
      uuid: input.idempotencyKey
    },
    body: {
      chat_mode: 'group',
      group_message_type: input.chatMode,
      chat_type: 'private',
      name: input.name,
      owner_id: input.ownerId,
      user_id_list: [input.ownerId],
      ...(initialBots.length > 0 ? { bot_id_list: initialBots } : {})
    }
  })

  const data = assertFeishuOk(createResp, 'Feishu im/v1/chats create failed')
  if (!data.chat_id) {
    throw new Error('Feishu im/v1/chats succeeded without returning chat_id')
  }

  const skippedBotAppIds = [...overflowBots]
  let finalCapReached = capReached

  if (remainingBots.length > 0) {
    const inviteResult = await inviteFeishuBots(
      transport,
      credentials,
      data.chat_id,
      remainingBots,
      1 + initialBots.length
    )
    skippedBotAppIds.push(...inviteResult.skippedAppIds)
    finalCapReached = finalCapReached || inviteResult.capReached
  }

  return {
    externalChatId: data.chat_id,
    name: input.name,
    skippedBotAppIds: [...new Set(skippedBotAppIds)],
    botCapReached: finalCapReached
  }
}

export async function inviteFeishuBots(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  chatId: string,
  appIds: readonly string[],
  existingBotCount = 1
): Promise<InviteBotsResult> {
  const unique = [...new Set(appIds)].filter((id) => id && id !== credentials.appId)
  const availableSlots = Math.max(0, FEISHU_MAX_BOTS_PER_GROUP - existingBotCount)
  const capReached = unique.length > availableSlots
  const toInvite = unique.slice(0, availableSlots)
  const skippedAppIds = unique.slice(availableSlots)
  const invitedAppIds: string[] = []

  for (const batch of chunkArray(toInvite, FEISHU_BOT_INVITE_BATCH_SIZE)) {
    try {
      const resp = await transport.requestJson<ChatMembersMutationData>(credentials, {
        method: 'POST',
        path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}/members`,
        query: {
          member_id_type: 'app_id',
          succeed_type: 1
        },
        body: { id_list: batch }
      })
      if (resp.code !== undefined && resp.code !== 0) {
        skippedAppIds.push(...batch)
        continue
      }
      const failedSet = new Set([
        ...(resp.data?.invalid_id_list ?? []),
        ...(resp.data?.not_existed_id_list ?? [])
      ])
      for (const appId of batch) {
        if (failedSet.has(appId)) {
          skippedAppIds.push(appId)
        } else {
          invitedAppIds.push(appId)
        }
      }
    } catch {
      skippedAppIds.push(...batch)
    }
  }

  return {
    invitedAppIds,
    skippedAppIds: [...new Set(skippedAppIds)],
    capReached
  }
}

/**
 * Removes other bound Agent Bots FIRST while the creating Bot still holds group admin rights,
 * then removes the creating Bot itself last. Best-effort: never throws.
 */
export async function removeFeishuBots(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  chatId: string,
  otherBotAppIds: readonly string[],
  creatingBotAppId?: string
): Promise<RemoveBotsResult> {
  const removedAppIds: string[] = []
  const failedAppIds: string[] = []

  const uniqueOthers = [...new Set(otherBotAppIds)].filter((id) => id && id !== creatingBotAppId)
  const orderedBatches = chunkArray(uniqueOthers, FEISHU_BOT_INVITE_BATCH_SIZE)
  if (creatingBotAppId) {
    orderedBatches.push([creatingBotAppId])
  }

  for (const batch of orderedBatches) {
    try {
      const resp = await transport.requestJson<ChatMembersMutationData>(credentials, {
        method: 'DELETE',
        path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}/members`,
        query: { member_id_type: 'app_id' },
        body: { id_list: batch }
      })
      if (resp.code !== undefined && resp.code !== 0) {
        failedAppIds.push(...batch)
        continue
      }
      const failedSet = new Set([
        ...(resp.data?.invalid_id_list ?? []),
        ...(resp.data?.not_existed_id_list ?? [])
      ])
      for (const appId of batch) {
        if (failedSet.has(appId)) {
          failedAppIds.push(appId)
        } else {
          removedAppIds.push(appId)
        }
      }
    } catch {
      failedAppIds.push(...batch)
    }
  }

  return { removedAppIds, failedAppIds }
}

export async function updateFeishuChannelName(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  chatId: string,
  name: string
): Promise<void> {
  const resp = await transport.requestJson(credentials, {
    method: 'PUT',
    path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
    body: { name }
  })
  assertFeishuOk(resp, 'Feishu im/v1/chats update name failed')
}

export async function listFeishuChannelBots(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  chatId: string
): Promise<readonly string[]> {
  const appIds = new Set<string>()
  let pageToken: string | undefined

  for (let page = 0; page < 10; page++) {
    const resp = await transport.requestJson<ChatMembersListData>(credentials, {
      method: 'GET',
      path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}/members`,
      query: {
        member_id_type: 'app_id',
        page_size: 100,
        page_token: pageToken
      }
    })
    if (resp.code !== undefined && resp.code !== 0) break
    for (const item of resp.data?.items ?? []) {
      if (item.member_id) appIds.add(item.member_id)
    }
    if (!resp.data?.has_more || !resp.data?.page_token) break
    pageToken = resp.data.page_token
  }

  return [...appIds]
}
