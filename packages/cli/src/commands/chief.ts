import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { requireStr } from './command-arg-helpers.js'

export const CHIEF_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'chief',
    verb: 'list',
    capabilityId: 'chief.list',
    summary:
      'Discover actions for this turn. Use --brief for names and descriptions or a name for its input schema.',
    usage: 'cowoo chief list [<name> | --brief]',
    flags: { brief: { type: 'boolean', description: 'Omit input schemas.' } },
    buildRequest: ({ flags, positionals }) => {
      const [name] = positionals
      if (positionals.length > 1 || (name && flags['brief'])) {
        throw new CliUsageError('Provide one action name or --brief.')
      }
      return {
        method: 'POST',
        path: '/api/chief/actions/list',
        body: name ? { name } : flags['brief'] ? { brief: true } : {}
      }
    }
  },
  {
    domain: 'chief',
    verb: 'call',
    capabilityId: 'chief.call',
    summary:
      'Run a listed action. Pass its arguments as one JSON object on stdin without a wrapper.',
    usage: 'cowoo chief call <name> [--stdin]',
    buildRequest: async (ctx) => {
      const name = requireStr(ctx.positionals[0], '<name>')
      if (ctx.positionals.length !== 1) {
        throw new CliUsageError('Pass arguments with --stdin.')
      }
      const text = await ctx.readBodyText()
      let args: unknown = {}
      try {
        if (text) {
          args = JSON.parse(text)
        }
      } catch {
        throw new CliUsageError('Expected JSON arguments.')
      }
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        throw new CliUsageError('Expected a JSON object.')
      }
      return { method: 'POST', path: '/api/chief/actions/call', body: { name, arguments: args } }
    }
  }
]
