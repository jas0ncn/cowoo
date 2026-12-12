import type {
  Agent,
  ConnectorAuthSession,
  ConnectorBotScope,
  ConnectorBotSummary,
  ConnectorChannelBinding,
  ConnectorPairingSession,
  ConnectorProviderId,
  ConnectorProviderOverview,
  ConnectorRegion,
  ConnectorProviderSettings,
  InteractionResponseInput,
  NativeGroupAccessDecision,
  DaemonRuntimeInfo
} from '@cowoo/shared'
import { daemonFetch } from './daemon-client'

export const fetchAllAgents = (daemon: DaemonRuntimeInfo) =>
  daemonFetch<{ agents: Agent[] }>(daemon, '/api/agents')

export const fetchConnectors = (daemon: DaemonRuntimeInfo) =>
  daemonFetch<{ providers: ConnectorProviderOverview[] }>(daemon, '/api/connectors')

export const updateConnectorSettings = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  patch: Partial<ConnectorProviderSettings> & { enabled?: boolean }
) =>
  daemonFetch<{ overview: ConnectorProviderOverview }>(
    daemon,
    `/api/connectors/${provider}/settings`,
    { method: 'PATCH', body: JSON.stringify(patch) }
  )

export const startConnectorAuthSession = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  body: {
    scope: ConnectorBotScope
    agentId?: string | null
    defaultProjectId?: string | null
    existingAppId?: string | null
  }
) =>
  daemonFetch<{ session: ConnectorAuthSession }>(
    daemon,
    `/api/connectors/${provider}/auth-sessions`,
    { method: 'POST', body: JSON.stringify(body) }
  )

export const refreshConnectorAuthSession = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  sessionId: string
) =>
  daemonFetch<{ session: ConnectorAuthSession }>(
    daemon,
    `/api/connectors/${provider}/auth-sessions/${encodeURIComponent(sessionId)}/refresh`,
    { method: 'POST' }
  )

export const cancelConnectorAuthSession = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  sessionId: string
) =>
  daemonFetch<{ ok: boolean }>(
    daemon,
    `/api/connectors/${provider}/auth-sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  )

export const submitManualConnectorAuth = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  sessionId: string,
  body: { appId: string; appSecret: string; domain?: ConnectorRegion }
) =>
  daemonFetch<{ bot: ConnectorBotSummary }>(
    daemon,
    `/api/connectors/${provider}/auth-sessions/${encodeURIComponent(sessionId)}/manual`,
    { method: 'POST', body: JSON.stringify(body) }
  )

export const connectConnectorBotManually = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  body: {
    scope: ConnectorBotScope
    agentId?: string | null
    defaultProjectId?: string | null
    appId: string
    appSecret: string
    domain?: ConnectorRegion
  }
) =>
  daemonFetch<{ bot: ConnectorBotSummary }>(daemon, `/api/connectors/${provider}/bots/manual`, {
    method: 'POST',
    body: JSON.stringify(body)
  })

export const recheckConnectorBot = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  botId: string
) =>
  daemonFetch<{ bot: ConnectorBotSummary }>(
    daemon,
    `/api/connectors/${provider}/bots/${encodeURIComponent(botId)}/recheck`,
    { method: 'POST' }
  )

export const updateConnectorBot = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  botId: string,
  patch: { enabled?: boolean; defaultProjectId?: string | null }
) =>
  daemonFetch<{ bot: ConnectorBotSummary }>(
    daemon,
    `/api/connectors/${provider}/bots/${encodeURIComponent(botId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) }
  )

export const deleteConnectorBot = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  botId: string
) =>
  daemonFetch<{ ok: boolean }>(
    daemon,
    `/api/connectors/${provider}/bots/${encodeURIComponent(botId)}`,
    { method: 'DELETE' }
  )

export const startConnectorPairing = (daemon: DaemonRuntimeInfo, provider: ConnectorProviderId) =>
  daemonFetch<{ pairing: ConnectorPairingSession }>(daemon, `/api/connectors/${provider}/pairing`, {
    method: 'POST'
  })

export const addConnectorAllowlistEntry = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  body: { id: string; idType: 'union_id' | 'open_id'; displayName?: string }
) =>
  daemonFetch<{ overview: ConnectorProviderOverview }>(
    daemon,
    `/api/connectors/${provider}/allowlist`,
    { method: 'POST', body: JSON.stringify(body) }
  )

export const removeConnectorAllowlistEntry = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  entryId: string
) =>
  daemonFetch<{ overview: ConnectorProviderOverview }>(
    daemon,
    `/api/connectors/${provider}/allowlist/${encodeURIComponent(entryId)}`,
    { method: 'DELETE' }
  )

export const connectProjectConnectorChannel = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  projectId: string,
  groupName?: string
) =>
  daemonFetch<{ binding: ConnectorChannelBinding }>(
    daemon,
    `/api/connectors/${provider}/projects/${encodeURIComponent(projectId)}/connect`,
    { method: 'POST', body: JSON.stringify(groupName ? { groupName } : {}) }
  )

export const connectThreadConnectorChannel = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  threadId: string,
  groupName?: string
) =>
  daemonFetch<{ binding: ConnectorChannelBinding }>(
    daemon,
    `/api/connectors/${provider}/threads/${encodeURIComponent(threadId)}/connect`,
    { method: 'POST', body: JSON.stringify(groupName ? { groupName } : {}) }
  )

export const updateConnectorBindingStatus = (
  daemon: DaemonRuntimeInfo,
  bindingId: string,
  action: 'pause' | 'resume'
) =>
  daemonFetch<{ binding: ConnectorChannelBinding }>(
    daemon,
    `/api/connectors/bindings/${encodeURIComponent(bindingId)}`,
    { method: 'PATCH', body: JSON.stringify({ action }) }
  )

export const disconnectConnectorBinding = (daemon: DaemonRuntimeInfo, bindingId: string) =>
  daemonFetch<{ ok: boolean }>(
    daemon,
    `/api/connectors/bindings/${encodeURIComponent(bindingId)}`,
    {
      method: 'DELETE'
    }
  )

export const decideNativeGroupRequest = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  id: string,
  decision: NativeGroupAccessDecision
) =>
  daemonFetch<{ overview: ConnectorProviderOverview }>(
    daemon,
    `/api/connectors/${provider}/native-groups/requests/${encodeURIComponent(id)}/decide`,
    { method: 'POST', body: JSON.stringify({ decision }) }
  )

export const revokeNativeGroupGrant = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  id: string
) =>
  daemonFetch<{ overview: ConnectorProviderOverview }>(
    daemon,
    `/api/connectors/${provider}/native-groups/grants/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  )

export const respondToNativeGroupApproval = (
  daemon: DaemonRuntimeInfo,
  provider: ConnectorProviderId,
  id: string,
  response: Exclude<InteractionResponseInput, { kind: 'connector_auth' }>
) =>
  daemonFetch<{ overview: ConnectorProviderOverview }>(
    daemon,
    `/api/connectors/${provider}/native-groups/tool-approvals/${encodeURIComponent(id)}/respond`,
    { method: 'POST', body: JSON.stringify(response) }
  )
