import { z } from 'zod'
import type { CowooMcpToolDefinition } from '../mcp/cowoo-mcp-tool-catalog.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from '../mcp/cowoo-mcp-tool-executor.js'
import type { ChiefSessionService } from './chief-session.js'

const PublishUpdateInput = z.object({ text: z.string().trim().min(1).max(20_000) }).strict()

export const CHIEF_PUBLISH_UPDATE: CowooMcpToolDefinition = {
  name: 'publish_chief_update',
  description:
    'Publish one private desktop update to the Owner about the current asynchronous report, when the report contains an actionable development. The update replies to the original request.',
  inputSchema: z.toJSONSchema(PublishUpdateInput)
}

export function publishChiefUpdate(
  session: ChiefSessionService,
  caller: CowooMcpCallerContext,
  args: unknown
): CowooMcpToolResult {
  const input = PublishUpdateInput.safeParse(args)
  if (!input.success) {
    return { isError: true, content: [{ type: 'text', text: 'An update needs non-empty text.' }] }
  }
  try {
    const id = session.publishReportUpdate(caller.sourceMessageId, input.data.text)
    return { content: [{ type: 'text', text: JSON.stringify({ message_id: id }) }] }
  } catch (error) {
    return {
      isError: true,
      content: [
        { type: 'text', text: error instanceof Error ? error.message : 'Update unavailable.' }
      ]
    }
  }
}
