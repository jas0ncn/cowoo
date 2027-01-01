import { WOO_THREAD_ID, type DaemonRuntimeInfo } from '@cowoo/shared'

export class DaemonRequestError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string
  ) {
    super(`Daemon ${status}: ${detail}`)
  }
}

export async function daemonResponse(
  daemon: DaemonRuntimeInfo,
  path: string,
  init?: RequestInit
): Promise<Response> {
  const response = await fetch(`http://${daemon.host}:${daemon.port}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${daemon.token}`,
      ...init?.headers
    }
  })
  if (!response.ok) {
    const text = await response.text()
    throw new DaemonRequestError(response.status, text)
  }
  return response
}

export async function daemonFetch<T>(
  daemon: DaemonRuntimeInfo,
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await daemonResponse(daemon, path, init)
  return (await response.json()) as T
}

export function conversationApiPath(threadId: string): string {
  return threadId === WOO_THREAD_ID ? '/api/woo' : `/api/threads/${threadId}`
}

export * from './connector-api'
