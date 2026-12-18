import type { CliCommandSpec } from '../cli-types.js'

export const PROJECT_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'project',
    verb: 'list',
    capabilityId: 'project.list',
    summary: 'List projects visible to the current principal.',
    usage: 'cowoo project list [--json]',
    buildRequest: () => ({ method: 'GET', path: '/api/projects' })
  }
]
