import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetAgent, targetProject } from './command-arg-helpers.js'

export const WORK_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'work',
    verb: 'mine',
    capabilityId: 'work.mine',
    summary: 'Summarize your own work across threads in the active project.',
    usage: 'cowoo work mine [--limit <n>] [--include-archived] [--json]',
    flags: {
      limit: { type: 'string', description: 'Maximum threads to include.' },
      'include-archived': { type: 'boolean', description: 'Include archived threads.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/agents/${requireStr(targetAgent(ctx), '--agent')}/work`,
      query: {
        limit: flagStr(ctx, 'limit'),
        includeArchived: ctx.flags['include-archived'] ? 'true' : undefined
      }
    })
  },
  {
    domain: 'work',
    verb: 'thread',
    capabilityId: 'work.thread',
    summary: 'Read your own messages and tool steps in a thread.',
    usage: 'cowoo work thread <threadId> [--mode outline|recent|range] [--limit <n>] [--json]',
    flags: {
      mode: { type: 'string', description: 'outline | recent | range.' },
      'start-message': { type: 'string', description: '1-based start message index.' },
      limit: { type: 'string', description: 'Maximum messages.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/threads/${requireStr(ctx.positionals[0], '<threadId>')}/agents/${requireStr(targetAgent(ctx), '--agent')}/work`,
      query: {
        mode: flagStr(ctx, 'mode'),
        startMessage: flagStr(ctx, 'start-message'),
        limit: flagStr(ctx, 'limit')
      }
    })
  },
  {
    domain: 'work',
    verb: 'project',
    capabilityId: 'work.project',
    summary: 'Summarize all agent work across the project (Lead/operator only).',
    usage: 'cowoo work project [--limit <n>] [--include-archived] [--json]',
    flags: {
      limit: { type: 'string', description: 'Maximum threads.' },
      'include-archived': { type: 'boolean', description: 'Include archived threads.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/work`,
      query: {
        limit: flagStr(ctx, 'limit'),
        agentId: flagStr(ctx, 'agent'),
        includeArchived: ctx.flags['include-archived'] ? 'true' : undefined
      }
    })
  }
]
