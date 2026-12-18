import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { flagStr, idempotencyHeader, requireStr, targetThread } from './command-arg-helpers.js'

export const DISCUSSION_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'discussion',
    verb: 'start',
    capabilityId: 'discussion.start',
    summary: 'Start or join the active internal discussion in the current thread.',
    usage: 'cowoo discussion start --topic <topic> [--participants <a,b>]',
    flags: {
      topic: { type: 'string', description: 'Short discussion topic.', required: true },
      participants: { type: 'string', description: 'Comma-separated initial teammate names.' }
    },
    buildRequest: (ctx) => {
      const participants = flagStr(ctx, 'participants')
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      return {
        method: 'POST',
        path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/discussions`,
        body: {
          topic: requireStr(flagStr(ctx, 'topic'), '--topic'),
          ...(participants?.length ? { participants } : {})
        }
      }
    }
  },
  {
    domain: 'discussion',
    verb: 'read',
    capabilityId: 'discussion.read',
    summary: 'Read recent internal peer messages in the active discussion.',
    usage: 'cowoo discussion read [--before <cursor>] [--limit <n>] [--json]',
    flags: {
      before: { type: 'string', description: 'Pagination cursor.' },
      limit: { type: 'string', description: 'Maximum messages to return.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/discussions/active`,
      query: { before: flagStr(ctx, 'before'), limit: flagStr(ctx, 'limit') }
    })
  },
  {
    domain: 'discussion',
    verb: 'send',
    capabilityId: 'discussion.send',
    summary: 'Send a peer message inside the active discussion.',
    usage: 'cowoo discussion send --to <agentName> (--stdin | --file <path> | <message>)',
    flags: { to: { type: 'string', description: 'Exact teammate name.', required: true } },
    buildRequest: async (ctx) => {
      const message = (await ctx.readBodyText()) ?? ctx.positionals.join(' ').trim()
      if (!message) {
        throw new CliUsageError('Provide message text, --stdin, or --file.')
      }
      return {
        method: 'POST',
        path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/discussions/active/messages`,
        headers: idempotencyHeader(ctx),
        body: { toAgent: requireStr(flagStr(ctx, 'to'), '--to'), message }
      }
    }
  },
  {
    domain: 'discussion',
    verb: 'close',
    capabilityId: 'discussion.close',
    summary: 'Atomically close the active discussion and publish its final summary.',
    usage: 'cowoo discussion close (--stdin | --file <path> | <summary>)',
    buildRequest: async (ctx) => {
      const summary = (await ctx.readBodyText()) ?? ctx.positionals.join(' ').trim()
      if (!summary) {
        throw new CliUsageError('Provide summary text, --stdin, or --file.')
      }
      return {
        method: 'POST',
        path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/discussions/active/close`,
        headers: idempotencyHeader(ctx),
        body: { summary }
      }
    }
  }
]
