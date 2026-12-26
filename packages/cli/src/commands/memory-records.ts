import { MEMORY_OPERATIONS } from '@cowoo/shared'
import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { argumentsObject, flagStr, requireStr } from './command-arg-helpers.js'

const page = {
  limit: { type: 'string', description: 'Page size from 1 to 50.' },
  offset: { type: 'string', description: 'Continue from nextOffset.' }
} as const

function pathId(id: unknown) {
  if (typeof id !== 'string' || !id || id === '.' || id === '..' || id.includes('/')) {
    throw new CliUsageError('Provide a valid memory ID.')
  }

  return encodeURIComponent(id)
}

export const MEMORY_RECORD_COMMANDS: readonly CliCommandSpec[] = [
  ...MEMORY_OPERATIONS.map<CliCommandSpec>(([capabilityId, method, path, , , summary]) => {
    const [domain, verb] = capabilityId.split('.') as [string, string]
    const mutation = method !== 'GET'
    const takesId = path.includes(':id')
    const search = verb === 'search'
    const paged = search || verb === 'list' || verb === 'candidates'
    const usage = [
      'cowoo',
      domain,
      verb,
      takesId ? (mutation ? '[<id>]' : '<id>') : '',
      search ? '--query <text>' : '',
      paged ? '[--limit <n>] [--offset <n>]' : '',
      mutation ? '(--stdin | --file <path>)' : ''
    ]
      .filter(Boolean)
      .join(' ')
    return {
      domain,
      verb,
      capabilityId,
      summary,
      usage,
      flags: {
        ...(paged ? page : {}),
        ...(search ? { query: { type: 'string', description: 'Search text.' } } : {})
      },
      buildRequest: async (ctx) => {
        if (
          ctx.flags.agent ||
          ctx.flags.project ||
          ctx.flags.thread ||
          ctx.positionals.length > Number(takesId)
        ) {
          throw new CliUsageError(usage)
        }

        const id = ctx.positionals[0]
        if (mutation) {
          const body = await argumentsObject({ ...ctx, positionals: [] })
          // Observations deduplicate by authenticated source message and habit.
          if (capabilityId !== 'memory.observe-user' && ctx.flags['idempotency-key']) {
            if (
              body.operationId !== undefined &&
              body.operationId !== ctx.flags['idempotency-key']
            ) {
              throw new CliUsageError('Conflicting operation IDs.')
            }

            body.operationId = ctx.flags['idempotency-key']
          }

          if (takesId) {
            if (id && body.id !== undefined && id !== body.id) {
              throw new CliUsageError('Conflicting memory IDs.')
            }

            return { method, path: path.replace(':id', pathId(id ?? body.id)), body }
          }

          return { method, path, body }
        }

        if (ctx.flags.stdin || ctx.flags.file) {
          throw new CliUsageError(usage)
        }

        return {
          method,
          path: takesId ? path.replace(':id', pathId(id)) : path,
          query: {
            limit: flagStr(ctx, 'limit'),
            offset: flagStr(ctx, 'offset'),
            query: search ? requireStr(flagStr(ctx, 'query'), '--query') : undefined
          }
        }
      }
    }
  }),
  ...['memory', 'profile'].map<CliCommandSpec>((domain) => ({
    domain,
    verb: 'schema',
    capabilityId: domain === 'memory' ? 'memory.list' : 'profile.get',
    summary: 'Inspect a command input schema for the current caller.',
    usage: 'cowoo ' + domain + ' schema <verb>',
    buildRequest: ({ positionals }) => {
      if (positionals.length !== 1) {
        throw new CliUsageError('Provide one command verb.')
      }

      return {
        method: 'GET',
        path: '/api/cli/context',
        query: { schema: domain + '.' + positionals[0] }
      }
    }
  }))
]
