import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetThread } from './command-arg-helpers.js'

export const SESSION_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'session',
    verb: 'read',
    capabilityId: 'session.read',
    summary: 'Read turns from an authorized referenced session.',
    usage: 'cowoo session read <sessionRef> [--mode outline|recent|range] [--limit <n>]',
    flags: {
      mode: { type: 'string', description: 'outline | recent | range.' },
      'start-turn': { type: 'string', description: '1-based start turn.' },
      limit: { type: 'string', description: 'Maximum turns.' },
      'include-tool-output': { type: 'boolean', description: 'Include tool output.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/session-context`,
      query: {
        sessionRef: requireStr(ctx.positionals[0], '<sessionRef>'),
        mode: flagStr(ctx, 'mode'),
        startTurn: flagStr(ctx, 'start-turn'),
        limit: flagStr(ctx, 'limit'),
        includeToolOutput: ctx.flags['include-tool-output'] ? 'true' : undefined
      }
    })
  },
  {
    domain: 'session',
    verb: 'search',
    capabilityId: 'session.search',
    summary: 'Search inside an authorized referenced session.',
    usage: 'cowoo session search <sessionRef> <query> [--limit <n>]',
    flags: { limit: { type: 'string', description: 'Maximum matches.' } },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/session-context/search`,
      query: {
        sessionRef: requireStr(ctx.positionals[0], '<sessionRef>'),
        query: requireStr(ctx.positionals[1], '<query>'),
        limit: flagStr(ctx, 'limit')
      }
    })
  }
]
