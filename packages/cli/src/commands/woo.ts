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

const flag = (description: string) => ({ type: 'string' as const, description })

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
      const plan = name.startsWith('plan_')
      const takesId = plan && !['create', 'list'].includes(verb)
      const search = name === 'woo_search_work' || name === 'woo_match_agents'
      const overview = name === 'woo_work_overview'
      const dispatches = name === 'woo_list_dispatches'
      const cancel = name === 'woo_cancel_dispatch'
      const page = overview || dispatches || name === 'woo_match_agents'
      const flags: Record<string, { type: 'string'; description: string }> = {}

      if (takesId && !['get', 'history', 'preview'].includes(verb)) {
        flags.revision = flag('Current item revision.')
      }

      if (plan && verb === 'snooze') {
        flags.until = flag('Future Unix time in milliseconds.')
      }

      if (plan && verb === 'list') {
        flags.status = flag('Filter by lifecycle status.')
        flags.offset = flag('Continue at this offset.')
        flags.limit = flag('Maximum items, from 1 to 50.')
      }

      if (search) {
        flags.query = flag('Search text or role keywords.')
      }

      if (page || search) {
        flags.project = flag('Filter by project ID.')
        flags.limit = flag('Page size, from 1 to 30.')
      }

      if (page) {
        flags.offset = flag('Continue from nextOffset.')
      }

      if (overview) {
        flags.status = flag('idle, running or paused_guard.')
        flags.since = flag('Inclusive update time in Unix milliseconds.')
      }

      if (dispatches) {
        flags.status = flag('queued, pending_confirm, dispatched or cancelled.')
        flags.request = flag('Original Woo request ID.')
        flags.thread = flag('Task thread ID.')
        flags.agent = flag('Recipient agent ID.')
      }

      if (cancel) {
        flags.message = flag('Woo dispatch message ID.')
      }

      const options = Object.keys(flags)
        .map((key) => ` [--${key} <value>]`)
        .join('')
      return {
        domain,
        verb,
        capabilityId,
        summary,
        flags,
        usage:
          'cowoo ' +
          command +
          (takesId ? ' [<id>]' : '') +
          options +
          (method === 'GET' ? '' : ' [--stdin | --file <path>]'),
        buildRequest: async (ctx) => {
          const body = await argumentsObject(
            takesId ? { ...ctx, positionals: ctx.positionals.slice(1) } : ctx
          )
          if (takesId && ctx.positionals[0]) {
            if (body.id && body.id !== ctx.positionals[0]) {
              throw new CliUsageError('Conflicting item IDs.')
            }

            body.id = ctx.positionals[0]
          }

          if (method === 'GET') {
            if (ctx.flags['stdin'] || ctx.flags['file']) {
              throw new CliUsageError('This command takes no input.')
            }

            return { method, path }
          }

          for (const key of ['query', 'status', 'limit', 'offset', 'since', 'until', 'revision']) {
            const value = ctx.flags[key]
            if (value !== undefined) {
              if (['limit', 'offset', 'since', 'until', 'revision'].includes(key)) {
                if (!/^\d+$/.test(String(value))) {
                  throw new CliUsageError(`Expected a nonnegative integer for --${key}.`)
                }

                body[key] = Number(value)
              } else {
                body[key] = value
              }
            }
          }

          for (const [option, key] of [
            ['message', 'messageId'],
            ['request', 'requestId'],
            ['project', 'projectId'],
            ['thread', 'threadId'],
            ['agent', 'agentId']
          ] as const) {
            if (ctx.flags[option] !== undefined) {
              body[key] = ctx.flags[option]
            }
          }

          return { method, path, body }
        }
      }
    }
  )
]
