import { runCowooCli } from '@cowoo/cli'
import { z } from 'zod'

export const COWOO_BRIDGE_TOOL_NAMES = {
  sendMessage: 'send_message',
  cowoo: 'cowoo'
} as const

export const SendMessageBridgeArgsSchema = z.strictObject({
  text: z.string().min(1).max(200_000),
  reply_to: z.string().min(1).max(200).optional(),
  thread_id: z.string().min(1).max(200).optional(),
  wait_for_human: z.boolean().optional()
})

export const CowooBridgeArgsSchema = z.strictObject({
  args: z.array(z.string()).min(1),
  stdin: z.string().optional()
})

export const COWOO_BRIDGE_MCP_TOOLS = [
  {
    name: COWOO_BRIDGE_TOOL_NAMES.sendMessage,
    description:
      'Publish Markdown in the current thread (or pass thread_id for another task thread in this project when explicitly asked). Only the first @Name or <mention>@Name</mention> wakes a teammate. Native final text is not delivered.',
    inputSchema: z.toJSONSchema(SendMessageBridgeArgsSchema, { io: 'input' })
  },
  {
    name: COWOO_BRIDGE_TOOL_NAMES.cowoo,
    description:
      'Run any Cowoo CLI command directly over authenticated REST (safe inside sandboxes). Pass argv tokens in `args` and optional multiline body in `stdin`. Run `args: ["--help"]` or `args: ["<domain>", "--help"]` to discover commands permitted for this turn.',
    inputSchema: z.toJSONSchema(CowooBridgeArgsSchema, { io: 'input' })
  }
] as const

export type BridgeMcpContentItem =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string }

export interface BridgeMcpToolResult {
  readonly isError?: boolean
  readonly content: BridgeMcpContentItem[]
}

export interface HandleBridgeToolInput {
  readonly baseUrl: string
  readonly token: string
  readonly threadId: string
  readonly name: string
  readonly args: unknown
  readonly idempotencyKey?: string
  readonly fetchImpl?: typeof fetch
}

function textResult(text: string, isError = false): BridgeMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

function isBrowserScreenshotArgs(args: readonly string[]): boolean {
  return args[0] === 'browser' && args[1] === 'screenshot'
}

function tryExtractImageContent(stdout: string): BridgeMcpContentItem | null {
  try {
    const parsed = JSON.parse(stdout) as { type?: unknown; data?: unknown; mimeType?: unknown }
    if (
      parsed.type === 'image' &&
      typeof parsed.data === 'string' &&
      typeof parsed.mimeType === 'string'
    ) {
      return { type: 'image', data: parsed.data, mimeType: parsed.mimeType }
    }
  } catch {
    // Non-JSON output is returned as plain text.
  }

  return null
}

export async function handleBridgeToolCall(
  input: HandleBridgeToolInput
): Promise<BridgeMcpToolResult> {
  const fetchImpl = input.fetchImpl ?? fetch

  if (input.name === COWOO_BRIDGE_TOOL_NAMES.sendMessage) {
    const parsed = SendMessageBridgeArgsSchema.safeParse(input.args)
    if (!parsed.success) {
      return textResult(`Invalid arguments: ${parsed.error.message}`, true)
    }

    const destThreadId = parsed.data.thread_id ?? 'current'
    const url = `${input.baseUrl.replace(/\/+$/, '')}/api/threads/${encodeURIComponent(destThreadId)}/publications`
    const payload = {
      text: parsed.data.text,
      ...(parsed.data.reply_to ? { replyTo: parsed.data.reply_to } : {}),
      ...(parsed.data.wait_for_human !== undefined
        ? { waitForHuman: parsed.data.wait_for_human }
        : {})
    }

    const send = () =>
      fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.token}`,
          ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {})
        },
        body: JSON.stringify(payload)
      })

    let response: Response
    try {
      response = await send().catch(() => send())
    } catch (error) {
      return textResult(
        `Failed to reach Cowoo daemon: ${error instanceof Error ? error.message : String(error)}`,
        true
      )
    }

    const text = await response.text()
    if (!response.ok) {
      return textResult(text || `HTTP ${response.status}`, true)
    }

    return textResult(text || '{"ok":true}', false)
  }

  if (input.name === COWOO_BRIDGE_TOOL_NAMES.cowoo) {
    const parsed = CowooBridgeArgsSchema.safeParse(input.args)
    if (!parsed.success) {
      return textResult(`Invalid arguments: ${parsed.error.message}`, true)
    }

    const cliArgs = [...parsed.data.args]
    const wantsMcpScreenshot =
      isBrowserScreenshotArgs(cliArgs) && !cliArgs.includes('--format') && !cliArgs.includes('-h')
    if (wantsMcpScreenshot) {
      cliArgs.push('--format', 'mcp')
    }

    let stdout = ''
    let stderr = ''
    const exitCode = await runCowooCli(
      cliArgs,
      {
        stdin: parsed.data.stdin,
        stdout: (chunk) => {
          stdout += chunk
        },
        stderr: (chunk) => {
          stderr += chunk
        }
      },
      {
        connection: {
          baseUrl: input.baseUrl.replace(/\/+$/, ''),
          token: input.token,
          mode: 'agent_turn'
        },
        defaultIdempotencyKey: input.idempotencyKey,
        fetchImpl
      }
    )

    if (exitCode !== 0) {
      return textResult((stderr || stdout || `cowoo exited with code ${exitCode}`).trim(), true)
    }

    if (wantsMcpScreenshot) {
      const image = tryExtractImageContent(stdout)
      if (image) {
        return { content: [image] }
      }
    }

    return textResult((stdout || stderr || 'ok').trim(), false)
  }

  return textResult(`Unknown Cowoo MCP tool: ${input.name}`, true)
}
