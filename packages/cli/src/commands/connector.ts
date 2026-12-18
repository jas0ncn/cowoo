import type { CliCommandSpec } from '../cli-types.js'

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
      path: `/api/connectors/${encodeURIComponent(ctx.positionals[0] || 'feishu')}/setup-guide`
    })
  }
]
