import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { requireStr, targetAgent, targetProject } from './command-arg-helpers.js'

export const GROWTH_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'domain-map',
    verb: 'read',
    capabilityId: 'domain_map.read',
    summary: 'Read the active project shared DOMAIN_MAP.md.',
    usage: 'cowoo domain-map read [--project <id>] [--json]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/domain-map`
    })
  },
  {
    domain: 'domain-map',
    verb: 'write',
    capabilityId: 'domain_map.write',
    summary: 'Save the active project shared DOMAIN_MAP.md.',
    usage: 'cowoo domain-map write (--stdin | --file <path>)',
    buildRequest: async (ctx) => {
      const content = await ctx.readBodyText()
      if (!content) {
        throw new CliUsageError('Provide DOMAIN_MAP.md content via --stdin or --file.')
      }
      return {
        method: 'PUT',
        path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/domain-map`,
        body: { content }
      }
    }
  },
  {
    domain: 'skill',
    verb: 'list',
    capabilityId: 'skill.list',
    summary: 'List your personal Cowoo skills.',
    usage: 'cowoo skill list [--agent <id>] [--json]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/skills`
    })
  },
  {
    domain: 'skill',
    verb: 'read',
    capabilityId: 'skill.read',
    summary: 'Read one of your personal Cowoo skills.',
    usage: 'cowoo skill read <slug>',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/skills/${encodeURIComponent(requireStr(ctx.positionals[0], '<slug>'))}`
    })
  },
  {
    domain: 'skill',
    verb: 'write',
    capabilityId: 'skill.write',
    summary: 'Create or update a personal Cowoo skill.',
    usage: 'cowoo skill write <slug> (--stdin | --file <path>)',
    buildRequest: async (ctx) => {
      const content = await ctx.readBodyText()
      if (!content) {
        throw new CliUsageError('Provide SKILL.md content via --stdin or --file.')
      }
      return {
        method: 'PUT',
        path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/skills/${encodeURIComponent(requireStr(ctx.positionals[0], '<slug>'))}`,
        body: { content }
      }
    }
  },
  {
    domain: 'skill',
    verb: 'delete',
    capabilityId: 'skill.delete',
    summary: 'Delete a personal Cowoo skill.',
    usage: 'cowoo skill delete <slug>',
    buildRequest: (ctx) => ({
      method: 'DELETE',
      path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/skills/${encodeURIComponent(requireStr(ctx.positionals[0], '<slug>'))}`
    })
  }
]
