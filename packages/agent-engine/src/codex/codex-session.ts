import { JsonRpcSession } from '../jsonrpc-session.js'
import { buildCodexLaunchArgs } from './codex-launch-args.js'
import { resolveCliExecutable } from '../resolve-cli-executable.js'
import type { AgentTurnInput } from '../engine-adapter-contract.js'
import type { createEngineTurnDiagnostics } from '../engine-turn-diagnostics.js'

export class CodexSession extends JsonRpcSession {
  lastTurnId?: string

  static async launch(
    input: AgentTurnInput,
    diagnostics: ReturnType<typeof createEngineTurnDiagnostics>
  ) {
    const mcpSpecs = input.mcpServers ?? []
    const args = buildCodexLaunchArgs({
      mcpSpecs,
      autoApprovePermissions:
        input.permissionMode === 'auto' || input.permissionMode === 'full-access',
      extraArgs: input.extraArgs
    })

    const executable = await resolveCliExecutable('codex', input.executableOverride, input.env)
    if (!executable && process.platform === 'win32') {
      const error = new Error('The configured Codex executable could not be resolved.')
      diagnostics.failed(error, 'executable_not_found')
      throw error
    }
    return new CodexSession(
      input.session,
      executable ?? (input.executableOverride?.trim() || 'codex'),
      args,
      { cwd: input.cwd, env: input.env }
    )
  }
}

export function codexWorkspaceOptions(input: AgentTurnInput) {
  return {
    cwd: input.cwd,
    approvalPolicy: input.permissionMode === 'full-access' ? 'never' : 'on-request',
    ...(input.permissionMode !== 'full-access' && {
      approvalsReviewer: input.permissionMode === 'auto' ? 'auto_review' : 'user'
    }),
    sandbox:
      input.permissionMode === 'full-access'
        ? 'danger-full-access'
        : input.permissionMode === 'auto'
          ? 'workspace-write'
          : 'read-only',
    // Local multi-repo mounts can point outside the symlink workspace.
    // Intentionally never add input.readonlyAttachmentDir — attachment snapshots stay read-only.
    config: { 'sandbox_workspace_write.writable_roots': input.workspaceMountPaths ?? [] }
  }
}
