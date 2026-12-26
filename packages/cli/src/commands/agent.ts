import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetAgent, targetProject } from './command-arg-helpers.js'

export const AGENT_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'agent',
    verb: 'list',
    capabilityId: 'agent.list',
    summary: 'List agents in the active project.',
    usage: 'cowoo agent list [--project <id>] [--json]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/agents`
    })
  },
  {
    domain: 'agent',
    verb: 'create',
    capabilityId: 'agent.create',
    summary: 'Create a teammate in the active project (Lead/operator only).',
    usage:
      'cowoo agent create --name <name> --summary <text> [--engine <engine>] [--model <model>] (--stdin | --file <path>)',
    flags: {
      name: { type: 'string', description: 'Teammate display name.', required: true },
      summary: { type: 'string', description: '1-line scope summary.', required: true },
      engine: { type: 'string', description: 'Optional engine override.' },
      model: { type: 'string', description: 'Optional model override.' }
    },
    buildRequest: async (ctx) => {
      const identityMd = await ctx.readBodyText()
      if (!identityMd) {
        throw new CliUsageError('Provide identity Markdown via --stdin or --file.')
      }

      const engine = flagStr(ctx, 'engine')
      const model = flagStr(ctx, 'model')

      return {
        method: 'POST',
        path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/agents`,
        body: {
          name: requireStr(flagStr(ctx, 'name'), '--name'),
          scope_summary: requireStr(flagStr(ctx, 'summary'), '--summary'),
          identity_md: identityMd,
          ...(engine ? { engine } : {}),
          ...(model ? { model } : {})
        }
      }
    }
  },
  {
    domain: 'agent',
    verb: 'update-identity',
    capabilityId: 'agent.update_identity',
    summary: 'Update your role identity Markdown and one-line roster summary.',
    usage: 'cowoo agent update-identity --summary <text> (--stdin | --file <path>)',
    flags: {
      summary: {
        type: 'string',
        description: '1-line scope summary (<= 160 chars).',
        required: true
      }
    },
    buildRequest: async (ctx) => {
      const identityMd = await ctx.readBodyText()
      if (!identityMd) {
        throw new CliUsageError('Provide identity Markdown via --stdin or --file.')
      }

      return {
        method: 'PUT',
        path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/identity`,
        body: { scopeSummary: requireStr(flagStr(ctx, 'summary'), '--summary'), identityMd }
      }
    }
  }
]
