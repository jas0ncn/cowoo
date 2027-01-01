import type { ConnectorAuthSession } from '@cowoo/shared'
import type { ConnectorAuthSessionManagerDeps } from './connector-auth-sessions.js'

export function registrationName(
  session: ConnectorAuthSession,
  deps: Pick<ConnectorAuthSessionManagerDeps, 'repository' | 'connectorRepo'>
) {
  let appName = session.scope === 'global' ? 'Woo' : 'Cowoo Bot'
  let appDescription =
    session.scope === 'global'
      ? 'Woo — personal assistant and synced Feishu channels'
      : 'Cowoo local AI workspace connector'
  if (session.scope === 'global' && session.existingAppId) {
    const existingBot = deps.connectorRepo.getGlobalBot(session.provider)
    if (existingBot?.externalAppId === session.existingAppId)
      appName = existingBot.botName || appName
  }
  if (session.scope === 'agent' && session.agentId) {
    const agent = deps.repository.getAgentById(session.agentId)
    if (agent) {
      const existing = deps.connectorRepo.getAgentBot(session.provider, session.agentId)
      const project =
        agent.scope !== 'global' && agent.projectId
          ? deps.repository.getProjectById(agent.projectId)?.name.trim()
          : null
      appName =
        (existing && existing.externalAppId === session.existingAppId && existing.botName) ||
        `${project || 'Cowoo'} ${agent.name}`
      appDescription = `Cowoo agent bot for ${agent.name}`
    }
  }

  return { appName, appDescription }
}
