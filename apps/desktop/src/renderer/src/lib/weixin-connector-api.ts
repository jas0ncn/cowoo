import type { DaemonRuntimeInfo, WeixinConnectorOverview, WeixinQrSession } from '@cowoo/shared'
import { daemonFetch } from './daemon-client'

export const fetchWeixinConnector = (daemon: DaemonRuntimeInfo) =>
  daemonFetch<{ overview: WeixinConnectorOverview; qrSession: WeixinQrSession | null }>(
    daemon,
    '/api/connectors/weixin'
  )

export const startWeixinQrSession = (daemon: DaemonRuntimeInfo) =>
  daemonFetch<{ session: WeixinQrSession }>(daemon, '/api/connectors/weixin/qr-sessions', {
    method: 'POST'
  })

export const submitWeixinQrVerifyCode = (
  daemon: DaemonRuntimeInfo,
  sessionId: string,
  verifyCode: string
) =>
  daemonFetch<{ session: WeixinQrSession }>(
    daemon,
    `/api/connectors/weixin/qr-sessions/${encodeURIComponent(sessionId)}/verify-code`,
    { method: 'POST', body: JSON.stringify({ verifyCode }) }
  )

export const refreshWeixinQrSession = (daemon: DaemonRuntimeInfo, sessionId: string) =>
  daemonFetch<{ session: WeixinQrSession }>(
    daemon,
    `/api/connectors/weixin/qr-sessions/${encodeURIComponent(sessionId)}/refresh`,
    { method: 'POST' }
  )

export const cancelWeixinQrSession = (daemon: DaemonRuntimeInfo, sessionId: string) =>
  daemonFetch<{ ok: boolean }>(
    daemon,
    `/api/connectors/weixin/qr-sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  )

export const updateWeixinSettings = (
  daemon: DaemonRuntimeInfo,
  patch: {
    enabled?: boolean
    defaultProjectId?: string | null
    defaultAgentId?: string | null
  }
) =>
  daemonFetch<{ overview: WeixinConnectorOverview }>(daemon, '/api/connectors/weixin/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch)
  })

export const disconnectWeixinAccount = (daemon: DaemonRuntimeInfo) =>
  daemonFetch<{ overview: WeixinConnectorOverview }>(daemon, '/api/connectors/weixin/account', {
    method: 'DELETE'
  })
