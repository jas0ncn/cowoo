import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { requireStr } from './command-arg-helpers.js'

export const CHIEF_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'chief',
    verb: 'list',
    capabilityId: 'chief.list',
    summary: 'List Chief actions and input schemas for the current turn.',
    usage: 'cowoo chief list',
    buildRequest: () => ({ method: 'POST', path: '/api/chief/actions/list', body: {} })
  },
  {
    domain: 'chief',
    verb: 'call',
    capabilityId: 'chief.call',
    summary: 'Run a listed Chief action with JSON arguments.',
    usage: 'cowoo chief call <name> [--stdin]',
    buildRequest: async (ctx) => {
      const name = requireStr(ctx.positionals[0], '<name>')
      const text = await ctx.readBodyText()
      let args: unknown = {}
      try {
        if (text) {
          args = JSON.parse(text)
        }
      } catch {
        throw new CliUsageError('Expected JSON arguments.')
      }
      return { method: 'POST', path: '/api/chief/actions/call', body: { name, arguments: args } }
    }
  }
]
