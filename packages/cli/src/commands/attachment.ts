import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetThread } from './command-arg-helpers.js'

export const ATTACHMENT_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'attachment',
    verb: 'list',
    capabilityId: 'attachment.list',
    summary: 'List attachments referenced in the current thread.',
    usage: 'cowoo attachment list [--json]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/attachments`
    })
  },
  {
    domain: 'attachment',
    verb: 'read',
    capabilityId: 'attachment.read',
    summary: 'Read UTF-8 lines from a thread attachment (32 KB cap).',
    usage: 'cowoo attachment read <attachmentId> [--start-line <n>] [--max-lines <n>]',
    flags: {
      'start-line': { type: 'string', description: '1-based start line.' },
      'max-lines': { type: 'string', description: 'Maximum lines (max 500).' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/attachments/${encodeURIComponent(requireStr(ctx.positionals[0], '<attachmentId>'))}/lines`,
      query: { startLine: flagStr(ctx, 'start-line'), maxLines: flagStr(ctx, 'max-lines') }
    })
  },
  {
    domain: 'attachment',
    verb: 'search',
    capabilityId: 'attachment.search',
    summary: 'Literal substring search inside a UTF-8 thread attachment.',
    usage: 'cowoo attachment search <attachmentId> <query> [--max-matches <n>]',
    flags: {
      'max-matches': { type: 'string', description: 'Maximum matches (max 50).' },
      'case-sensitive': { type: 'boolean', description: 'Case-sensitive match.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/attachments/${encodeURIComponent(requireStr(ctx.positionals[0], '<attachmentId>'))}/search`,
      query: {
        query: requireStr(ctx.positionals[1], '<query>'),
        maxMatches: flagStr(ctx, 'max-matches'),
        caseSensitive: ctx.flags['case-sensitive'] ? 'true' : undefined
      }
    })
  }
]
