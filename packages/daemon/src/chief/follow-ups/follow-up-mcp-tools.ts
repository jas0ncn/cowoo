import { z } from 'zod'
import type { CowooMcpToolDefinition } from '../../mcp/cowoo-mcp-tool-catalog.js'
import type { CowooMcpToolResult } from '../../mcp/cowoo-mcp-tool-executor.js'
import type { FollowUpsStore } from '../follow-ups-store.js'
import { keepBothFollowUps } from '../follow-ups-store.js'

const UpdateInput = z.strictObject({
  content: z.string().max(60_000).describe('Full new FOLLOW_UPS.md content.'),
  expectedVersion: z.string().min(1).describe('Version from chief_read_follow_ups.')
})

export const FOLLOW_UP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: 'chief_read_follow_ups',
    description: 'Read FOLLOW_UPS.md, the only list of open items Chief tracks, with its version.',
    inputSchema: z.toJSONSchema(z.strictObject({}))
  },
  {
    name: 'chief_update_follow_ups',
    description:
      'Replace FOLLOW_UPS.md. If the owner edited it since you read it, the latest text is kept and your attempt is appended for review.',
    inputSchema: z.toJSONSchema(UpdateInput)
  }
]

const text = (value: unknown, isError = false): CowooMcpToolResult => ({
  isError,
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
})

/** Callers must already be authenticated as an active Chief turn. */
export async function callFollowUpTool(
  store: FollowUpsStore,
  name: string,
  args: unknown
): Promise<CowooMcpToolResult | undefined> {
  const chief = { kind: 'chief' } as const
  if (name === 'chief_read_follow_ups') return text(await store.read(chief))
  if (name !== 'chief_update_follow_ups') return undefined
  const input = UpdateInput.safeParse(args)
  if (!input.success) return text('Provide content and expectedVersion.', true)
  const result = await store.write(chief, input.data.content, input.data.expectedVersion)
  if (result.status === 'conflict') {
    // Never overwrite a user edit: keep the latest text and append the attempt for review.
    const merged = await store.update(chief, (latest) =>
      keepBothFollowUps(latest, input.data.content)
    )
    return text({ status: 'conflict_kept_both', result: merged.status })
  }
  return text(result, result.status === 'rejected')
}
