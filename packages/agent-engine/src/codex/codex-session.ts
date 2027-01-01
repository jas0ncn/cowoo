import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { engineDisplayName, enginePreset } from '@cowoo/shared'
import { JsonRpcSession } from '../jsonrpc-session.js'
import { buildCodexLaunchArgs } from './codex-launch-args.js'
import { resolveCliExecutable } from '../resolve-cli-executable.js'
import type { AgentTurnInput } from '../engine-adapter-contract.js'
import type { createEngineTurnDiagnostics } from '../engine-turn-diagnostics.js'

interface CodexAskPermissions {
  readonly permissions: string
  readonly runtimeWorkspaceRoots: readonly string[]
  readonly approvalPolicy: 'on-request'
  readonly approvalsReviewer: 'user'
}

export interface CodexThreadResponse {
  readonly model?: string
  readonly thread?: { id?: string; name?: string | null; turns?: { id: string }[] }
  readonly activePermissionProfile?: { id: string; extends: string | null } | null
  readonly approvalPolicy?: string
  readonly approvalsReviewer?: string
  readonly runtimeWorkspaceRoots?: readonly string[]
  readonly sandbox?: { type: string; networkAccess?: boolean }
}

export class CodexSession extends JsonRpcSession {
  private constructor(
    input: AgentTurnInput,
    executable: string,
    args: readonly string[],
    readonly askPermissions?: CodexAskPermissions
  ) {
    super(input.session, executable, args, { cwd: input.cwd, env: input.env })
  }

  static async launch(
    input: AgentTurnInput,
    diagnostics: ReturnType<typeof createEngineTurnDiagnostics>
  ) {
    const args = buildCodexLaunchArgs({
      mcpSpecs: input.mcpServers,
      autoApprovePermissions:
        input.permissionMode === 'auto' || input.permissionMode === 'full-access',
      extraArgs: input.inferenceOnly
        ? [
            '-c',
            'mcp_servers={}',
            '-c',
            'features.shell_tool=false',
            '-c',
            'features.unified_exec=false',
            '-c',
            'features.multi_agent=false',
            '-c',
            'features.apps=false',
            '-c',
            'web_search="disabled"'
          ]
        : input.extraArgs
    })
    const askPermissions = createAskPermissions(input)
    if (askPermissions) {
      const profile = askPermissions.permissions
      // An explicit root deny would carry over to Owner-approved escalations.
      args.push(
        '-c',
        `default_permissions="${profile}"`,
        '-c',
        `permissions.${profile}.filesystem={ ":minimal" = "read", ":workspace_roots" = { "." = "read" } }`,
        '-c',
        `permissions.${profile}.network.enabled=false`
      )
    }

    const defaultCommand = enginePreset(input.engine).command ?? 'codex'
    const displayName = engineDisplayName(input.engine)
    const executable = await resolveCliExecutable(
      defaultCommand,
      input.executableOverride,
      input.env
    )
    if (!executable && process.platform === 'win32') {
      const error = new Error(`The configured ${displayName} executable could not be resolved.`)
      diagnostics.failed(error, 'executable_not_found')
      throw error
    }
    return new CodexSession(
      input,
      executable ?? (input.executableOverride?.trim() || defaultCommand),
      args,
      askPermissions
    )
  }

  workspaceOptions(input: AgentTurnInput) {
    const workspace = {
      cwd: input.cwd,
      ...(input.inferenceOnly ? { ephemeral: true, environments: [] } : {})
    }
    if (this.askPermissions) return { ...workspace, ...this.askPermissions }

    return {
      ...workspace,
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
      config: { 'sandbox_workspace_write.writable_roots': input.workspaceMountPaths ?? [] }
    }
  }

  async startThread(input: AgentTurnInput) {
    const result = await this.client.request<CodexThreadResponse>(
      'thread/start',
      {
        ...this.workspaceOptions(input),
        ...(input.model && { model: input.model }),
        ...(input.systemContext.trim() && { developerInstructions: input.systemContext })
      },
      input.signal
    )
    const threadId = result?.thread?.id
    if (!threadId) {
      const displayName = engineDisplayName(input.engine)
      throw new Error(`${displayName} app-server did not return thread.id from thread/start.`)
    }
    this.confirmAskPermissions(result)
    return { id: threadId, model: result.model, name: result.thread?.name }
  }

  confirmAskPermissions(response: CodexThreadResponse | undefined) {
    const expected = this.askPermissions
    if (!expected) return

    // Older app servers can silently ignore named permission profiles.
    if (
      response?.activePermissionProfile?.id !== expected.permissions ||
      response.activePermissionProfile.extends !== null ||
      response.approvalPolicy !== expected.approvalPolicy ||
      response.approvalsReviewer !== expected.approvalsReviewer ||
      !isDeepStrictEqual(
        new Set(response.runtimeWorkspaceRoots),
        new Set(expected.runtimeWorkspaceRoots)
      ) ||
      response.sandbox?.type !== 'readOnly' ||
      response.sandbox.networkAccess !== false
    ) {
      throw new Error(
        'Codex could not enforce workspace-only Ask permissions. Check the Codex version and permission configuration.'
      )
    }
  }
}

function createAskPermissions(input: AgentTurnInput): CodexAskPermissions | undefined {
  if (
    input.engine !== 'codex' ||
    input.permissionMode === 'auto' ||
    input.permissionMode === 'full-access'
  )
    return undefined

  return {
    // Named profiles merge across config layers. Use a fresh name to avoid inheriting local grants.
    permissions: `cowoo-ask-${randomUUID()}`,
    runtimeWorkspaceRoots: input.inferenceOnly
      ? []
      : [...new Set([input.cwd, ...(input.workspaceMountPaths ?? [])])],
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user'
  }
}
