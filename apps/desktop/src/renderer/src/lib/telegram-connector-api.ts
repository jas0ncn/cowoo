import {
  TelegramDeliveriesResponseSchema,
  TelegramErrorResponseSchema,
  TelegramOverviewResponseSchema,
  TelegramStartBindingResponseSchema,
  TelegramStartPairingResponseSchema,
  type DaemonRuntimeInfo,
  type TelegramCreateBotInputSchema,
  type TelegramDecisionInputSchema,
  type TelegramIssue,
  type TelegramStartBindingInputSchema,
  type TelegramUpdateBindingInputSchema,
  type TelegramUpdateBotInputSchema
} from '@cowoo/shared'
import { DaemonRequestError, daemonFetch } from './daemon-client'

export class TelegramRequestError extends Error {
  constructor(
    readonly code: TelegramIssue['code'],
    readonly retryAt?: number
  ) {
    super(code)
  }
}

function readError(error: unknown): TelegramRequestError {
  if (error instanceof DaemonRequestError) {
    const issue = readIssue(error.detail)
    if (issue) return new TelegramRequestError(issue.code, issue.retryAt)
    if (error.status === 401 || error.status === 403) return new TelegramRequestError('forbidden')
  }
  return new TelegramRequestError('connection_failed')
}

function readIssue(detail: string): TelegramIssue | null {
  try {
    const parsed = TelegramErrorResponseSchema.safeParse(JSON.parse(detail))
    return parsed.success ? parsed.data.error : null
  } catch {
    return null
  }
}

async function request<Response>(
  daemon: DaemonRuntimeInfo,
  schema: { parse(data: unknown): Response },
  path: string,
  method = 'GET',
  body?: object
): Promise<Response> {
  try {
    const data = await daemonFetch<unknown>(daemon, `/api/connectors/telegram${path}`, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body) })
    })
    return schema.parse(data)
  } catch (error) {
    throw readError(error)
  }
}

const overview = (daemon: DaemonRuntimeInfo, path = '', method = 'GET', body?: object) =>
  request(daemon, TelegramOverviewResponseSchema, path, method, body)

type CreateBot = ReturnType<typeof TelegramCreateBotInputSchema.parse>
type UpdateBot = ReturnType<typeof TelegramUpdateBotInputSchema.parse>
type StartBinding = ReturnType<typeof TelegramStartBindingInputSchema.parse>
type UpdateBinding = ReturnType<typeof TelegramUpdateBindingInputSchema.parse>
type Decision = ReturnType<typeof TelegramDecisionInputSchema.parse>['decision']

export const telegramApi = {
  overview,
  createBot: (daemon: DaemonRuntimeInfo, input: CreateBot) =>
    overview(daemon, '/bots', 'POST', input),
  updateBot: (daemon: DaemonRuntimeInfo, botId: string, input: UpdateBot) =>
    overview(daemon, `/bots/${encodeURIComponent(botId)}`, 'PATCH', input),
  disconnectBot: (daemon: DaemonRuntimeInfo, botId: string) =>
    overview(daemon, `/bots/${encodeURIComponent(botId)}`, 'DELETE'),
  switchToPolling: (daemon: DaemonRuntimeInfo, botId: string) =>
    overview(daemon, `/bots/${encodeURIComponent(botId)}/switch-to-polling`, 'POST'),
  startPairing: (daemon: DaemonRuntimeInfo, botId: string) =>
    request(daemon, TelegramStartPairingResponseSchema, '/pairings', 'POST', { botId }),
  confirmPairing: (daemon: DaemonRuntimeInfo, pairingId: string) =>
    overview(daemon, `/pairings/${encodeURIComponent(pairingId)}/confirm`, 'POST'),
  cancelPairing: (daemon: DaemonRuntimeInfo, pairingId: string) =>
    overview(daemon, `/pairings/${encodeURIComponent(pairingId)}`, 'DELETE'),
  revokeOwner: (daemon: DaemonRuntimeInfo) => overview(daemon, '/owner', 'DELETE'),
  startBinding: (daemon: DaemonRuntimeInfo, input: StartBinding) =>
    request(daemon, TelegramStartBindingResponseSchema, '/binding-requests', 'POST', input),
  cancelBinding: (daemon: DaemonRuntimeInfo, requestId: string) =>
    overview(daemon, `/binding-requests/${encodeURIComponent(requestId)}`, 'DELETE'),
  updateBinding: (daemon: DaemonRuntimeInfo, bindingId: string, input: UpdateBinding) =>
    overview(daemon, `/bindings/${encodeURIComponent(bindingId)}`, 'PATCH', input),
  unbind: (daemon: DaemonRuntimeInfo, bindingId: string, expectedRevision: number) =>
    overview(
      daemon,
      `/bindings/${encodeURIComponent(bindingId)}?expectedRevision=${expectedRevision}`,
      'DELETE'
    ),
  updateBindingBot: (
    daemon: DaemonRuntimeInfo,
    bindingId: string,
    botId: string,
    expectedRevision: number,
    enabled: boolean
  ) =>
    overview(
      daemon,
      `/bindings/${encodeURIComponent(bindingId)}/bots/${encodeURIComponent(botId)}`,
      'PUT',
      { expectedRevision, enabled }
    ),
  decideJoin: (daemon: DaemonRuntimeInfo, requestId: string, decision: Decision) =>
    overview(daemon, `/join-requests/${encodeURIComponent(requestId)}/decision`, 'POST', {
      decision
    }),
  revokeGrant: (daemon: DaemonRuntimeInfo, bindingId: string, userId: string) =>
    overview(
      daemon,
      `/bindings/${encodeURIComponent(bindingId)}/grants/${encodeURIComponent(userId)}`,
      'DELETE'
    ),
  decideFullAccess: (daemon: DaemonRuntimeInfo, requestId: string, decision: Decision) =>
    overview(daemon, `/full-access-requests/${encodeURIComponent(requestId)}/decision`, 'POST', {
      decision
    }),
  deliveries: (daemon: DaemonRuntimeInfo, threadId: string) =>
    request(
      daemon,
      TelegramDeliveriesResponseSchema,
      `/deliveries?threadId=${encodeURIComponent(threadId)}`
    )
}
