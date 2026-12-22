import { CliUsageError, type CliCommandContext } from '../cli-types.js'

export function flagStr(ctx: CliCommandContext, name: string): string | undefined {
  const val = ctx.flags[name]
  return typeof val === 'string' && val.length > 0 ? val : undefined
}

export function flagStrList(ctx: CliCommandContext, name: string): string[] {
  const val = ctx.flags[name]
  if (typeof val === 'string') {
    return [val]
  }

  if (Array.isArray(val)) {
    return val.filter((item): item is string => typeof item === 'string')
  }

  return []
}

export function requireStr(value: string | undefined, label: string): string {
  if (!value) {
    throw new CliUsageError(`Missing required ${label}.`)
  }
  return value
}

export function targetProject(ctx: CliCommandContext): string {
  return flagStr(ctx, 'project') ?? (ctx.connection.mode === 'agent_turn' ? 'current' : '')
}

export function targetThread(ctx: CliCommandContext): string {
  return flagStr(ctx, 'thread') ?? (ctx.connection.mode === 'agent_turn' ? 'current' : '')
}

export function targetAgent(ctx: CliCommandContext): string {
  return flagStr(ctx, 'agent') ?? (ctx.connection.mode === 'agent_turn' ? 'me' : '')
}

export function idempotencyHeader(ctx: CliCommandContext): Record<string, string> | undefined {
  const key = flagStr(ctx, 'idempotency-key') ?? ctx.defaultIdempotencyKey
  return key ? { 'Idempotency-Key': key } : undefined
}
