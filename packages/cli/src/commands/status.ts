import type { CliCommandSpec } from '../cli-types.js'

export const STATUS_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'status',
    verb: '',
    capabilityId: 'status.health',
    summary: 'Check Cowoo daemon health.',
    usage: 'cowoo status [--json]',
    buildRequest: () => ({ method: 'GET', path: '/health' })
  },
  {
    domain: 'whoami',
    verb: '',
    capabilityId: 'cli.context',
    summary: 'Show active principal, caller IDs, and permitted capabilities.',
    usage: 'cowoo whoami [--json]',
    buildRequest: () => ({ method: 'GET', path: '/api/cli/context' })
  }
]
