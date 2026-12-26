import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { requireStr, targetAgent } from './command-arg-helpers.js'

export const MEMORY_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'memory',
    verb: 'topics',
    capabilityId: 'memory.topics',
    summary: 'List saved memory topics and index for your agent.',
    usage: 'cowoo memory topics [--agent <id>] [--json]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/agents/${requireStr(targetAgent(ctx), '--agent')}/memory`
    })
  },
  {
    domain: 'memory',
    verb: 'read',
    capabilityId: 'memory.read',
    summary: 'Read the pinned index ("index") or a topic memory note.',
    usage: 'cowoo memory read <topic>',
    buildRequest: (ctx) => {
      const topic = requireStr(ctx.positionals[0], '<topic>')
      const agentId = requireStr(targetAgent(ctx), '--agent')
      return topic === 'index'
        ? { method: 'GET', path: `/api/agents/${agentId}/memory` }
        : {
            method: 'GET',
            path: `/api/agents/${agentId}/memory/topics/${encodeURIComponent(topic)}`
          }
    }
  },
  {
    domain: 'memory',
    verb: 'write',
    capabilityId: 'memory.write',
    summary: 'Write the pinned index ("index") or a topic memory note.',
    usage: 'cowoo memory write <topic> (--stdin | --file <path>)',
    buildRequest: async (ctx) => {
      const topic = requireStr(ctx.positionals[0], '<topic>')
      const content = await ctx.readBodyText()
      if (!content) {
        throw new CliUsageError('Provide memory content via --stdin or --file.')
      }
      const agentId = requireStr(targetAgent(ctx), '--agent')
      return topic === 'index'
        ? { method: 'PUT', path: `/api/agents/${agentId}/memory`, body: { memoryIndexMd: content } }
        : {
            method: 'PUT',
            path: `/api/agents/${agentId}/memory/topics/${encodeURIComponent(topic)}`,
            body: { content }
          }
    }
  },
  {
    domain: 'memory',
    verb: 'delete',
    capabilityId: 'memory.delete',
    summary: 'Delete a topic note from your memory store.',
    usage: 'cowoo memory delete <topic>',
    buildRequest: (ctx) => {
      const topic = requireStr(ctx.positionals[0], '<topic>')
      const agentId = requireStr(targetAgent(ctx), '--agent')
      return {
        method: 'DELETE',
        path: `/api/agents/${agentId}/memory/topics/${encodeURIComponent(topic)}`
      }
    }
  }
]
