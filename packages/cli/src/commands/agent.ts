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
    verb: 'update-identity',
    capabilityId: 'memory.write_index',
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
        path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/memory`,
        body: { scopeSummary: requireStr(flagStr(ctx, 'summary'), '--summary'), identityMd }
      }
    }
  }
]
