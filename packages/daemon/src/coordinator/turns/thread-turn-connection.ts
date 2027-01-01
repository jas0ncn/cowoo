import { isDeepStrictEqual } from 'node:util'
import { WOO_THREAD_ID, configuredEngineExecutable, resolveThreadAgent } from '@cowoo/shared'
import {
  currentAgentPermission,
  currentAgentTurnModel
} from '../../agents/agent-engine-preferences.js'
import { resolveTurnModel, splitCliArgs, type AgentTurnInput } from '@cowoo/agent-engine'
import { enabledEngineSettings, type ThreadTurnRequest } from './thread-turn-input.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ThreadEngineSessions } from './thread-engine-sessions.js'
import { buildAgentCliEnv } from '../../cli/cowoo-cli-launcher.js'
import { buildCowooMcpStdioSpecs } from '../../mcp/cowoo-mcp-launcher.js'

export async function connectThreadTurn(
  deps: ThreadTurnRunnerDeps,
  params: ThreadTurnRequest,
  prepared: AgentTurnInput,
  sessions?: ThreadEngineSessions
): Promise<AgentTurnInput> {
  const { project, thread, agent } = params
  const { signal } = prepared
  const woo = thread.id === WOO_THREAD_ID
  const inquiry = deps.isPrivateInquiryThread?.(thread.id) === true
  const externalUntrusted = params.origin !== undefined && params.origin.senderTrustTier !== 'owner'
  const telegram = params.origin?.provider === 'telegram'
  const telegramGroup = telegram && params.origin?.telegram?.chatType !== 'private'
  // Retire the idle local process before authorizing a remote turn in a shared direct session.
  if (params.origin && (woo || (telegram && !telegramGroup)) && sessions) {
    await sessions.clear({ threadId: thread.id })
  }
  signal.throwIfAborted()
  const engineCli = enabledEngineSettings(deps, agent.engine)
  const extraEnv = engineCli && Object.keys(engineCli.env).length > 0 ? engineCli.env : undefined
  const extraArgs =
    !externalUntrusted && !telegram && engineCli?.extraArgs
      ? splitCliArgs(engineCli.extraArgs)
      : undefined

  const effectiveAgent = resolveThreadAgent(agent, thread)
  const configuredPermission = currentAgentPermission(deps, effectiveAgent)
  if (telegram && !deps.authorizeTelegramTurn)
    throw new Error('Telegram turn authorization is unavailable.')
  const telegramPermission = telegram ? deps.authorizeTelegramTurn?.(params) : undefined
  const permissionMode =
    externalUntrusted || inquiry || (woo && params.wooInternalReport)
      ? 'ask'
      : telegram
        ? (telegramPermission ?? 'ask')
        : configuredPermission

  const input = {
    ...prepared,
    ...(woo
      ? resolveTurnModel(agent.engine, agent.model, params.reasoning, agent.reasoning)
      : currentAgentTurnModel(deps, effectiveAgent, params.reasoning)),
    executableOverride: configuredEngineExecutable(engineCli),
    extraArgs,
    env: extraEnv,
    permissionMode
  }
  const caller = {
    projectId: project.id,
    threadId: thread.id,
    agentId: agent.id,
    sourceMessageId: params.agentMessage.id
  }
  const browserMcpEnabled =
    !woo &&
    !inquiry &&
    !externalUntrusted &&
    (deps.browserStore?.getSettings().agentMcpEnabled ?? true)
  const grant = {
    caller,
    browser: browserMcpEnabled,
    permissionMode: telegramGroup
      ? ('ask' as const)
      : telegram && permissionMode !== 'ask'
        ? configuredPermission
        : permissionMode,
    origin: params.origin,
    ...(params.humanTriggered ? { humanTriggered: true } : {})
  }
  // Automated and remote Woo turns must never borrow the local owner's process.
  const reusable =
    !telegram &&
    (!woo || (!params.origin && !params.wooInternalReport && !params.memoryTask)) &&
    ['pi', 'opencode', 'claude', 'codex'].includes(agent.engine)
  const session =
    reusable && deps.turnMcpCredentials
      ? await sessions?.checkout(input, grant, deps.turnMcpCredentials)
      : undefined

  // Checkout may have waited for an incompatible process to exit.
  if (session && !isDeepStrictEqual(engineCli, deps.engineSettingsStore?.get(agent.engine))) {
    await sessions?.release(caller.sourceMessageId)
    return connectThreadTurn(deps, params, prepared, sessions)
  }

  let bearerToken = deps.daemonToken
  if (session) {
    bearerToken = session.credentials.token
  } else if (deps.turnMcpCredentials) {
    bearerToken = deps.turnMcpCredentials.issue(caller, browserMcpEnabled, signal, grant)
  } else if (
    woo ||
    inquiry ||
    telegram ||
    agent.engine === 'pi' ||
    params.origin?.nativeGroupBotId
  ) {
    throw new Error('This turn requires scoped Cowoo MCP credentials.')
  }

  const agentEnv = buildAgentCliEnv(deps.paths, {
    daemonUrl: deps.getDaemonUrl(),
    turnToken: bearerToken !== deps.daemonToken ? bearerToken : undefined,
    projectId: caller.projectId,
    threadId: caller.threadId,
    agentId: caller.agentId,
    baseEnv: extraEnv
  })

  return {
    ...input,
    session,
    env: agentEnv,
    mcpServers: buildCowooMcpStdioSpecs({
      url: deps.getDaemonUrl(),
      bearerToken,
      ...caller,
      browserMcpEnabled
    })
  }
}
