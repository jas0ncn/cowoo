import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import {
  flagStr,
  requireStr,
  targetProject,
  targetThread
} from './command-arg-helpers.js'

function providerArg(ctx: { readonly positionals: readonly string[] }): string {
  return ctx.positionals[0]?.trim() || 'feishu'
}

export const CONNECTOR_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'connector',
    verb: 'list',
    capabilityId: 'connector.list',
    summary: 'Inspect configured remote chat connectors (no secrets).',
    usage: 'cowoo connector list [--json]',
    buildRequest: () => ({ method: 'GET', path: '/api/connectors' })
  },
  {
    domain: 'connector',
    verb: 'guide',
    capabilityId: 'connector.guide',
    summary: 'Show setup instructions for a connector provider.',
    usage: 'cowoo connector guide [provider]',
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/connectors/${encodeURIComponent(providerArg(ctx))}/setup-guide`
    })
  },
  {
    domain: 'connector',
    verb: 'configure-bot',
    capabilityId: 'connector.configure_bot',
    summary: 'Open a desktop-local QR authorization card to connect or re-authorize a bot.',
    usage:
      'cowoo connector configure-bot [provider] --scope <global|agent> [--agent-name <name>] [--default-project <id>]',
    flags: {
      scope: { type: 'string', description: 'Bot scope: global or agent.', required: true },
      'agent-name': { type: 'string', description: 'Agent name for an agent-scoped bot.' },
      'default-project': {
        type: 'string',
        description: 'Default project ID for a global agent bot.'
      }
    },
    buildRequest: (ctx) => {
      const scope = requireStr(flagStr(ctx, 'scope'), '--scope')
      if (scope !== 'global' && scope !== 'agent') {
        throw new CliUsageError('--scope must be "global" or "agent".')
      }

      const agentName = flagStr(ctx, 'agent-name')
      const defaultProjectId = flagStr(ctx, 'default-project')
      return {
        method: 'POST',
        path: `/api/connectors/${encodeURIComponent(providerArg(ctx))}/auth-sessions`,
        body: {
          scope,
          ...(agentName ? { agentName } : {}),
          ...(defaultProjectId ? { defaultProjectId } : {})
        }
      }
    }
  },
  {
    domain: 'connector',
    verb: 'pair',
    capabilityId: 'connector.pair',
    summary: 'Start a 6-digit pairing session for the connector.',
    usage: 'cowoo connector pair [provider]',
    buildRequest: (ctx) => ({
      method: 'POST',
      path: `/api/connectors/${encodeURIComponent(providerArg(ctx))}/pairing`
    })
  },
  {
    domain: 'connector',
    verb: 'connect-project',
    capabilityId: 'connector.connect_project',
    summary: 'Create and bind a remote group for the current project.',
    usage: 'cowoo connector connect-project [provider] [--group-name <name>] [--project <id>]',
    flags: {
      'group-name': { type: 'string', description: 'Optional new group name.' }
    },
    buildRequest: (ctx) => {
      const groupName = flagStr(ctx, 'group-name')
      return {
        method: 'POST',
        path: `/api/connectors/${encodeURIComponent(providerArg(ctx))}/projects/${encodeURIComponent(requireStr(targetProject(ctx), '--project'))}/connect`,
        body: groupName ? { groupName } : {}
      }
    }
  },
  {
    domain: 'connector',
    verb: 'connect-thread',
    capabilityId: 'connector.connect_thread',
    summary: 'Create and bind a standalone remote group for the current task thread.',
    usage: 'cowoo connector connect-thread [provider] [--group-name <name>] [--thread <id>]',
    flags: {
      'group-name': { type: 'string', description: 'Optional new group name.' }
    },
    buildRequest: (ctx) => {
      const groupName = flagStr(ctx, 'group-name')
      return {
        method: 'POST',
        path: `/api/connectors/${encodeURIComponent(providerArg(ctx))}/threads/${encodeURIComponent(requireStr(targetThread(ctx), '--thread'))}/connect`,
        body: groupName ? { groupName } : {}
      }
    }
  },
  {
    domain: 'connector',
    verb: 'manage',
    capabilityId: 'connector.manage_binding',
    summary: 'Pause, resume, or disconnect a channel binding.',
    usage:
      'cowoo connector manage <pause|resume|disconnect> --binding <bindingId> [--provider <provider>]',
    flags: {
      binding: { type: 'string', description: 'Channel binding ID.', required: true },
      provider: { type: 'string', description: 'Connector provider (default feishu).' }
    },
    buildRequest: (ctx) => {
      const action = requireStr(ctx.positionals[0], '<pause|resume|disconnect>')
      if (action !== 'pause' && action !== 'resume' && action !== 'disconnect') {
        throw new CliUsageError('<action> must be "pause", "resume", or "disconnect".')
      }

      const bindingId = encodeURIComponent(requireStr(flagStr(ctx, 'binding'), '--binding'))
      const provider = flagStr(ctx, 'provider')
      const query = provider ? { provider } : undefined
      if (action === 'disconnect') {
        return {
          method: 'DELETE',
          path: `/api/connectors/bindings/${bindingId}`,
          ...(query ? { query } : {})
        }
      }

      return {
        method: 'PATCH',
        path: `/api/connectors/bindings/${bindingId}`,
        ...(query ? { query } : {}),
        body: { action }
      }
    }
  }
]
