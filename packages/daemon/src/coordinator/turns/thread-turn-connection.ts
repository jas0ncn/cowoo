import type { AgentTurnInput } from '@cowoo/agent-engine'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ThreadEngineSessions } from './thread-engine-sessions.js'
import { buildAgentCliEnv } from '../../cli/cowoo-cli-launcher.js'
import { buildCowooMcpStdioSpecs } from '../../mcp/cowoo-mcp-launcher.js'

export async function connectThreadTurn(
  deps: ThreadTurnRunnerDeps,
  params: ThreadTurnRequest,
  input: AgentTurnInput,
  sessions?: ThreadEngineSessions
): Promise<AgentTurnInput> {
  const { project, thread, agent } = params
  const { signal, env: extraEnv, permissionMode } = input
  const collaborator = params.origin?.senderTrustTier === 'collaborator'
  const caller = {
    projectId: project.id,
    threadId: thread.id,
    agentId: agent.id,
    sourceMessageId: params.agentMessage.id
  }
  const browserMcpEnabled =
    !collaborator && (deps.browserStore?.getSettings().agentMcpEnabled ?? true)
  const grant = {
    caller,
    browser: browserMcpEnabled,
    permissionMode: permissionMode ?? 'ask',
    origin: params.origin
  }
  const reusable = ['pi', 'opencode', 'claude', 'codex'].includes(agent.engine)
  const session =
    reusable && deps.turnMcpCredentials
      ? await sessions?.checkout(input, grant, deps.turnMcpCredentials)
      : undefined

  let bearerToken = deps.daemonToken
  if (session) {
    bearerToken = session.credentials.token
  } else if (deps.turnMcpCredentials) {
    bearerToken = deps.turnMcpCredentials.issue(caller, browserMcpEnabled, signal, grant)
  } else if (agent.engine === 'pi' || params.origin?.nativeGroupBotId) {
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
