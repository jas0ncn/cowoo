import { CliUsageError, type CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr, targetThread } from './command-arg-helpers.js'

export const WORKTREE_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'worktree',
    verb: 'setup',
    capabilityId: 'worktree.setup',
    summary: 'Provision isolated Git worktrees for selected repositories.',
    usage: 'cowoo worktree setup --branch <name> <repo...>',
    flags: { branch: { type: 'string', description: 'Short Git branch name.', required: true } },
    buildRequest: (ctx) => {
      if (ctx.positionals.length === 0) {
        throw new CliUsageError('Provide at least one repository name.')
      }
      return {
        method: 'POST',
        path: `/api/threads/${requireStr(targetThread(ctx), '--thread')}/worktrees`,
        body: {
          repos: [...ctx.positionals],
          branchName: requireStr(flagStr(ctx, 'branch'), '--branch')
        }
      }
    }
  }
]
