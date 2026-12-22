import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { EngineMcpStdioSpec } from '../engine-adapter-contract.js'
import type { PiRecord, PiRpcClient } from './pi-rpc-client.js'

const BRIDGE_SOURCE = `import { readFile } from 'node:fs/promises'
import { readFileSync, unlinkSync } from 'node:fs'

export default function (pi) {
  const configFile = new URL('./cowoo-mcp.json', import.meta.url)
  const {
    servers,
    dynamicContext,
    check,
    approvalTitle,
    autoApprovedTools = []
  } = JSON.parse(readFileSync(configFile, 'utf8'))
  unlinkSync(configFile)
  const alwaysApproved = new Set(autoApprovedTools)

  if (dynamicContext) {
    pi.on('before_agent_start', async (event) => {
      const context = await readFile(new URL('./context.md', import.meta.url), 'utf8')
      if (event.systemPromptOptions?.sections) {
        event.systemPromptOptions.sections.cowoo = context
      } else {
        return { systemPrompt: event.systemPrompt + '\\n\\n' + context }
      }
    })
  }

  if (approvalTitle) {
    pi.on('tool_call', async (event, ctx) => {
      if (alwaysApproved.has(event.toolName)) return
      try {
        if (!ctx.signal?.aborted) {
          const detail = JSON.stringify({ name: event.toolName, input: event.input, parent: event.parentToolCallId })
          const approved = await ctx.ui.confirm(approvalTitle, detail)
          if (approved === true && !ctx.signal?.aborted) return
        }
      } catch {
        // A dismissed or unavailable UI must leave the tool blocked.
      }

      return { block: true, reason: 'Cowoo did not approve this tool call.' }
    })
  }

  for (const { name, ...config } of servers) pi.registerMcpServer(name, config)

  pi.registerCommand(check, {
    description: 'Check Cowoo tool readiness',
    async handler(_args, ctx) {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const tools = pi.getActiveTools()
        if (servers.every(({ name }) => tools.some(tool => tool.startsWith('mcp__' + name + '__')))) {
          ctx.ui.notify(check, 'info')
          return
        }
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }
  })
}
`

export async function preparePiMcp(
  directory: string,
  specs: readonly EngineMcpStdioSpec[],
  ask: boolean,
  dynamicContext = false
) {
  const nonce = randomUUID().replaceAll('-', '')
  const check = `cowoo-check-${nonce}`
  const approvalTitle = ask ? `cowoo-approve-${nonce}` : undefined
  const extension = join(directory, 'cowoo-mcp.mjs')
  const servers = specs.map(({ name, command, args, env }) => ({
    name,
    command,
    args,
    env,
    exposure: 'direct'
  }))

  const autoApprovedTools = specs.flatMap(({ name, alwaysAutoApproveTools }) =>
    (alwaysAutoApproveTools ?? []).map((tool) => `mcp__${name}__${tool}`)
  )

  await writeFile(extension, BRIDGE_SOURCE, { mode: 0o600 })
  await writeFile(
    join(directory, 'cowoo-mcp.json'),
    JSON.stringify({ servers, dynamicContext, check, approvalTitle, autoApprovedTools }),
    {
      mode: 0o600
    }
  )

  let ready = false
  return {
    extension,
    approvalTitle,
    observe(event: PiRecord) {
      if (
        event.type === 'extension_ui_request' &&
        event.method === 'notify' &&
        event.message === check
      )
        ready = true
    },
    async verify(rpc: PiRpcClient) {
      const { commands } = z
        .object({ commands: z.array(z.object({ name: z.string() })) })
        .parse(await rpc.request('get_commands'))
      if (commands.some(({ name }) => name === check)) {
        const response = await rpc.request('prompt', { message: `/${check}` })
        ready &&= z.object({ disposition: z.literal('handled') }).safeParse(response).success
      }

      if (!ready)
        throw new Error(
          'Pi could not verify the Cowoo extension. Check tool approval support and MCP configuration.'
        )
    }
  }
}
