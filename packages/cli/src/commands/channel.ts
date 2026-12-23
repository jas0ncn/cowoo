import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetThread } from './command-arg-helpers.js'

export const CHANNEL_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'channel',
    verb: 'history',
    capabilityId: 'channel.history',
    summary: 'Read recent messages from the active native Feishu group.',
    usage: 'cowoo channel history [--limit <n>] [--scope thread|chat] [--cursor <c>]',
    flags: {
      limit: { type: 'string', description: 'Maximum messages.' },
      scope: { type: 'string', description: 'thread | chat.' },
      cursor: { type: 'string', description: 'Pagination cursor.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/channel-history`,
      query: {
        limit: flagStr(ctx, 'limit'),
        scope: flagStr(ctx, 'scope'),
        cursor: flagStr(ctx, 'cursor')
      }
    })
  },
  {
    domain: 'channel',
    verb: 'search',
    capabilityId: 'channel.search',
    summary: 'Search recent messages in the active native Feishu group.',
    usage: 'cowoo channel search <query> [--limit <n>]',
    flags: { limit: { type: 'string', description: 'Maximum matches.' } },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/channel-history/search`,
      query: { query: requireStr(ctx.positionals[0], '<query>'), limit: flagStr(ctx, 'limit') }
    })
  },
  {
    domain: 'channel',
    verb: 'message',
    capabilityId: 'channel.message',
    summary: 'Read one message from the active native Feishu group history.',
    usage: 'cowoo channel message <messageId> [--download-attachments]',
    flags: {
      'download-attachments': {
        type: 'boolean',
        description: 'Download attachments referenced by the message.'
      }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/channel-history/messages/${encodeURIComponent(requireStr(ctx.positionals[0], '<messageId>'))}`,
      query: {
        downloadAttachments: ctx.flags['download-attachments'] ? 'true' : undefined
      }
    })
  }
]
