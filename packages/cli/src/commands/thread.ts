import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import {
  flagStr,
  flagStrList,
  idempotencyHeader,
  requireStr,
  targetProject,
  targetThread
} from './command-arg-helpers.js'

export const THREAD_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'thread',
    verb: 'list',
    capabilityId: 'thread.list',
    summary: 'List threads in the active project.',
    usage: 'cowoo thread list [--project <id>] [--json]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/threads`
    })
  },
  {
    domain: 'thread',
    verb: 'messages',
    capabilityId: 'thread.messages',
    summary: 'Read recent published messages and working agents in a thread.',
    usage: 'cowoo thread messages [--thread <id>] [--before <cursor>] [--json]',
    flags: { before: { type: 'string', description: 'Pagination cursor.' } },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/publications`,
      query: { before: flagStr(ctx, 'before') }
    })
  },
  {
    domain: 'thread',
    verb: 'send',
    capabilityId: 'thread.send',
    summary: 'Publish Markdown in the current or specified task thread.',
    usage:
      'cowoo thread send [--thread <id>] [--reply-to <msgId>] [--wait-for-human] (--stdin | --file <path> | <text>)',
    flags: {
      'reply-to': { type: 'string', description: 'Public message ID to reply to.' },
      'wait-for-human': {
        type: 'boolean',
        description: 'Pause discussion heartbeat for user input.'
      }
    },
    buildRequest: async (ctx) => {
      const text = (await ctx.readBodyText()) ?? ctx.positionals.join(' ').trim()
      if (!text) {
        throw new CliUsageError('Provide message text, --stdin, or --file <path>.')
      }
      return {
        method: 'POST',
        path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/publications`,
        headers: idempotencyHeader(ctx),
        body: {
          text,
          ...(flagStr(ctx, 'reply-to') ? { replyTo: flagStr(ctx, 'reply-to') } : {}),
          ...(ctx.flags['wait-for-human'] ? { waitForHuman: true } : {})
        }
      }
    }
  },
  {
    domain: 'thread',
    verb: 'title',
    capabilityId: 'thread.title',
    summary: 'Rename the current task thread.',
    usage: 'cowoo thread title <title>',
    buildRequest: (ctx) => ({
      method: 'PATCH',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}`,
      body: { title: requireStr(ctx.positionals.join(' ').trim() || undefined, '<title>') }
    })
  },
  {
    domain: 'thread',
    verb: 'create',
    capabilityId: 'thread.create',
    summary: 'Create a task thread in the active project.',
    usage:
      'cowoo thread create --title <title> [--subdir <path>] [--create-subdir] [--opening-message <text>...] [--project <id>] [--json]',
    flags: {
      title: { type: 'string', description: 'Thread title.', required: true },
      subdir: {
        type: 'string',
        description: 'Project subdirectory path for local workspace mode (locked after creation).'
      },
      'create-subdir': {
        type: 'boolean',
        description: 'Create missing subdirectories recursively when paired with --subdir.'
      },
      'opening-message': {
        type: 'string',
        multiple: true,
        description: 'Opening Markdown message to publish in order.'
      }
    },
    buildRequest: (ctx) => {
      const title = requireStr(flagStr(ctx, 'title')?.trim(), '--title')
      const hasSubdir = ctx.flags['subdir'] !== undefined
      const rawSubdir = typeof ctx.flags['subdir'] === 'string' ? ctx.flags['subdir'].trim() : ''
      if (hasSubdir && !rawSubdir) {
        throw new CliUsageError('--subdir must be a non-empty folder path.')
      }

      const createSubdir = ctx.flags['create-subdir'] === true
      if (createSubdir && !hasSubdir) {
        throw new CliUsageError('--create-subdir requires --subdir <path>.')
      }

      const openingMessages = flagStrList(ctx, 'opening-message')
      if (openingMessages.some((msg) => !msg.trim())) {
        throw new CliUsageError('--opening-message must not be empty.')
      }

      return {
        method: 'POST',
        path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/threads`,
        headers: idempotencyHeader(ctx),
        body: {
          title,
          ...(hasSubdir
            ? {
                localWorkspace: {
                  mode: createSubdir ? 'create' : 'existing',
                  path: rawSubdir
                }
              }
            : {}),
          ...(openingMessages.length > 0 ? { openingMessages } : {})
        }
      }
    }
  }
]
