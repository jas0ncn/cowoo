import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetProject } from './command-arg-helpers.js'

export const PROJECT_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'project',
    verb: 'list',
    capabilityId: 'project.list',
    summary: 'List projects visible to the current principal.',
    usage: 'cowoo project list [--json]',
    buildRequest: () => ({ method: 'GET', path: '/api/projects' })
  },
  {
    domain: 'project',
    verb: 'subdirs',
    capabilityId: 'project.subdirs',
    summary: 'List project subdirectories available for local-mode thread binding.',
    usage: 'cowoo project subdirs [--query <q>] [--project <id>] [--json]',
    flags: {
      query: { type: 'string', description: 'Case-insensitive substring filter for folder paths.' }
    },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: `/api/projects/${requireStr(targetProject(ctx), '--project')}/subdirectories`,
      query: { q: flagStr(ctx, 'query') }
    })
  }
]
