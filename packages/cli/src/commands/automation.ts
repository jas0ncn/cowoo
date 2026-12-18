import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr } from './command-arg-helpers.js'

export const AUTOMATION_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'automation',
    verb: 'list',
    capabilityId: 'automation.list',
    summary: 'List scheduled automations.',
    usage: 'cowoo automation list [--all-projects] [--json]',
    flags: { 'all-projects': { type: 'boolean', description: 'Include all projects.' } },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: '/api/automations',
      query: {
        allProjects: ctx.flags['all-projects'] ? 'true' : undefined,
        projectId: flagStr(ctx, 'project')
      }
    })
  },
  {
    domain: 'automation',
    verb: 'delete',
    capabilityId: 'automation.delete',
    summary: 'Delete an automation task by ID.',
    usage: 'cowoo automation delete <id>',
    buildRequest: (ctx) => ({
      method: 'DELETE',
      path: `/api/automations/${encodeURIComponent(requireStr(ctx.positionals[0], '<id>'))}`
    })
  },
  {
    domain: 'automation',
    verb: 'run',
    capabilityId: 'automation.run',
    summary: 'Trigger an automation immediately.',
    usage: 'cowoo automation run <id>',
    buildRequest: (ctx) => ({
      method: 'POST',
      path: `/api/automations/${encodeURIComponent(requireStr(ctx.positionals[0], '<id>'))}/run`
    })
  }
]
