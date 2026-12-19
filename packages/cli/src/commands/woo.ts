import { WOO_OPERATIONS } from '@cowoo/shared'
import { CliUsageError, type CliCommandSpec, type CliCommandContext } from '../cli-types.js'

async function argumentsObject(ctx: CliCommandContext): Promise<Record<string, unknown>> {
  if (ctx.positionals.length || (ctx.flags['stdin'] && ctx.flags['file'])) {
    throw new CliUsageError('Pass a JSON object using --stdin or --file.')
  }

  const text = await ctx.readBodyText()
  if (text === undefined) {
    return {}
  }

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new CliUsageError('Expected JSON arguments.')
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CliUsageError('Expected a JSON object.')
  }

  return value as Record<string, unknown>
}

export const WOO_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'woo',
    verb: 'list',
    capabilityId: 'woo.list',
    summary: 'Discover commands for this turn or inspect a single input schema.',
    usage: 'cowoo woo list [<domain> <verb> | --brief]',
    flags: { brief: { type: 'boolean', description: 'Omit input schemas.' } },
    buildRequest: ({ flags, positionals }) => {
      const name = positionals.join(' ')
      if (positionals.length > 2 || (name && flags['brief'])) {
        throw new CliUsageError('Provide one command or --brief.')
      }

      return {
        method: 'POST',
        path: '/api/woo/actions/list',
        body: name ? { name } : flags['brief'] ? { brief: true } : {}
      }
    }
  },
  ...WOO_OPERATIONS.map<CliCommandSpec>(
    ({ domain, verb, capabilityId, summary, command, path, method, name }) => {
      const search = name === 'woo_search_work'
      return {
        domain,
        verb,
        capabilityId,
        summary,
        usage:
          'cowoo ' +
          command +
          (method === 'GET'
            ? ''
            : (search ? ' [--query <text>] [--limit <n>]' : '') + ' [--stdin | --file <path>]'),
        ...(search && {
          flags: {
            query: { type: 'string', description: 'Project, thread or message text.' },
            limit: { type: 'string', description: 'Maximum results.' }
          }
        }),
        buildRequest: async (ctx) => {
          const body = await argumentsObject(ctx)
          if (method === 'GET') {
            if (ctx.flags['stdin'] || ctx.flags['file']) {
              throw new CliUsageError('This command takes no input.')
            }

            return { method, path }
          }

          if (search && ctx.flags['query'] !== undefined) {
            body.query = ctx.flags['query']
          }

          if (search && ctx.flags['limit'] !== undefined) {
            body.limit = Number(ctx.flags['limit'])
          }

          for (const [flag, key] of [
            ['project', 'projectId'],
            ['thread', 'threadId'],
            ['agent', 'agentId']
          ] as const) {
            if (ctx.flags[flag] !== undefined) {
              body[key] = ctx.flags[flag]
            }
          }

          return { method, path, body }
        }
      }
    }
  )
]
