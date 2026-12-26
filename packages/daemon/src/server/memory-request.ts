import type { Context } from 'hono'
import { z } from 'zod'
import { MemoryError } from '../memory/memory-reader.js'
export function fail(c: Context, error: unknown) {
  const status =
    error instanceof MemoryError ? error.status : error instanceof z.ZodError ? 'invalid' : null
  if (!status) throw error
  return c.json(
    { status, error: status },
    { invalid: 400, forbidden: 403, not_found: 404, conflict: 409 }[status] as 400 | 403 | 404 | 409
  )
}

export function query(c: Context) {
  const args: Record<string, unknown> = { ...c.req.query() }
  for (const key of ['limit', 'offset']) {
    if (typeof args[key] === 'string') {
      if (!/^\d+$/.test(args[key])) throw new MemoryError('invalid')
      args[key] = Number(args[key])
    }
  }
  return args
}
