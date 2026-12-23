import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr } from './command-arg-helpers.js'

function parseRunContext(raw: string | undefined): 'new_thread' | 'fixed_thread' | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (raw === 'new_thread' || raw === 'fixed_thread') {
    return raw
  }
  throw new CliUsageError('--run-context must be "new_thread" or "fixed_thread".')
}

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
    verb: 'create',
    capabilityId: 'automation.create',
    summary: 'Create a scheduled automation.',
    usage:
      'cowoo automation create --name <name> --schedule <cron> --agent <id> (--stdin | --file <path> | <prompt>) [--run-context new_thread|fixed_thread] [--thread <id|current>] [--disabled] [--project <id>]',
    flags: {
      name: { type: 'string', description: 'Short display name.', required: true },
      schedule: {
        type: 'string',
        description: '5-field cron expression or macro (@hourly, @daily, @weekly).',
        required: true
      },
      agent: { type: 'string', description: 'Active project agent ID.', required: true },
      'run-context': {
        type: 'string',
        description: 'new_thread (default) or fixed_thread.'
      },
      thread: {
        type: 'string',
        description: 'Target thread ID or "current" for fixed_thread. Omit to bind the current thread.'
      },
      disabled: { type: 'boolean', description: 'Create the automation disabled.' }
    },
    buildRequest: async (ctx) => {
      const prompt = ((await ctx.readBodyText()) ?? ctx.positionals.join(' ')).trim()
      if (!prompt) {
        throw new CliUsageError(
          'Provide automation instructions via --stdin, --file, or positional text.'
        )
      }

      const runContext = parseRunContext(flagStr(ctx, 'run-context'))
      const threadId = flagStr(ctx, 'thread')
      const projectId = flagStr(ctx, 'project')
      const body: Record<string, unknown> = {
        name: requireStr(flagStr(ctx, 'name'), '--name'),
        prompt,
        schedule: requireStr(flagStr(ctx, 'schedule'), '--schedule'),
        agentId: requireStr(flagStr(ctx, 'agent'), '--agent'),
        ...(runContext ? { runContext } : {}),
        ...(threadId ? { threadId } : {}),
        ...(ctx.flags['disabled'] ? { enabled: false } : {}),
        ...(projectId ? { projectId } : {})
      }
      return { method: 'POST', path: '/api/automations', body }
    }
  },
  {
    domain: 'automation',
    verb: 'update',
    capabilityId: 'automation.update',
    summary: 'Update a scheduled automation by ID.',
    usage:
      'cowoo automation update <id> [--name <name>] [--schedule <cron>] [--agent <id>] [--run-context new_thread|fixed_thread] [--thread <id|current>] [--enable | --disable] [--stdin | --file <path> | <prompt>]',
    flags: {
      name: { type: 'string', description: 'Short display name.' },
      schedule: {
        type: 'string',
        description: '5-field cron expression or macro (@hourly, @daily, @weekly).'
      },
      agent: { type: 'string', description: 'Replacement active project agent ID.' },
      'run-context': {
        type: 'string',
        description: 'new_thread or fixed_thread.'
      },
      thread: {
        type: 'string',
        description: 'Target thread ID or "current" for fixed_thread.'
      },
      enable: { type: 'boolean', description: 'Enable the automation.' },
      disable: { type: 'boolean', description: 'Disable the automation.' }
    },
    buildRequest: async (ctx) => {
      const id = requireStr(ctx.positionals[0], '<id>')
      if (ctx.flags.enable && ctx.flags.disable) {
        throw new CliUsageError('Use only one of --enable or --disable.')
      }

      const prompt = ((await ctx.readBodyText()) ?? ctx.positionals.slice(1).join(' ')).trim()
      const runContext = parseRunContext(flagStr(ctx, 'run-context'))
      const name = flagStr(ctx, 'name')
      const schedule = flagStr(ctx, 'schedule')
      const agentId = flagStr(ctx, 'agent')
      const threadId = flagStr(ctx, 'thread')
      const body: Record<string, unknown> = {
        ...(name ? { name } : {}),
        ...(schedule ? { schedule } : {}),
        ...(agentId ? { agentId } : {}),
        ...(runContext ? { runContext } : {}),
        ...(threadId ? { threadId } : {}),
        ...(ctx.flags.enable ? { enabled: true } : ctx.flags.disable ? { enabled: false } : {}),
        ...(prompt ? { prompt } : {})
      }
      if (Object.keys(body).length === 0) {
        throw new CliUsageError('Provide at least one field to update.')
      }

      return { method: 'PATCH', path: `/api/automations/${encodeURIComponent(id)}`, body }
    }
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
