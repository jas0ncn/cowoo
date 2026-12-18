import { Worker } from 'node:worker_threads'
import { AntigravitySessionProvider } from './antigravity-session-provider.js'
import { ClaudeSessionProvider } from './claude-session-provider.js'
import { CodexSessionProvider } from './codex-session-provider.js'
import { CursorSessionProvider } from './cursor-session-provider.js'
import type {
  ExternalSessionMethod,
  ExternalSessionReply,
  ExternalSessionRequest
} from './external-session-worker.js'
import type { ExternalSessionProvider } from './session-provider-contract.js'

const IDLE_WORKER_MS = 60_000
const STALLED_WORKER_MS = 5 * 60_000

type ProviderMethod<K extends ExternalSessionMethod> = NonNullable<ExternalSessionProvider[K]>

export function createExternalSessionWorkers() {
  const shutdown: Array<() => Promise<void>> = []

  function wrap(provider: ExternalSessionProvider): ExternalSessionProvider {
    let worker: Worker | undefined
    let stopped = false
    let sequence = 0
    const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()

    let timer: NodeJS.Timeout | undefined

    function release(error: Error) {
      clearTimeout(timer)
      worker = undefined
      for (const request of pending.values()) request.reject(error)
      pending.clear()
    }

    function scheduleCleanup(current: Worker) {
      clearTimeout(timer)
      if (!pending.size) current.unref()
      timer = setTimeout(
        () => {
          if (worker !== current) return
          release(new Error('External session worker stopped responding'))
          void current.terminate()
        },
        pending.size ? STALLED_WORKER_MS : IDLE_WORKER_MS
      ).unref()
    }

    function start(): Worker {
      const current = new Worker(new URL('./external-session-worker.js', import.meta.url), {
        workerData: provider.group
      })
      const fail = (error: Error) => {
        if (worker !== current) return
        release(error)
      }
      current.on('error', fail)
      current.on('exit', (code) => fail(new Error(`External session worker exited (${code})`)))
      current.on('message', (reply: ExternalSessionReply) => {
        if (worker !== current) return
        const request = pending.get(reply.id)
        if (!request) return
        pending.delete(reply.id)
        if ('error' in reply) request.reject(new Error(reply.error))
        else request.resolve(reply.value)
        scheduleCleanup(current)
      })
      return current
    }

    function call<K extends ExternalSessionMethod>(
      method: K,
      ...args: Parameters<ProviderMethod<K>>
    ) {
      return new Promise<unknown>((resolve, reject) => {
        if (stopped) {
          reject(new Error('External session worker has stopped'))
          return
        }
        const current = (worker ??= start())
        const id = ++sequence
        current.ref()
        try {
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node worker messages have no web origin.
          current.postMessage({ id, method, args } satisfies ExternalSessionRequest)
          pending.set(id, { resolve, reject })
          if (pending.size === 1) scheduleCleanup(current)
        } catch (error) {
          if (!pending.size) scheduleCleanup(current)
          reject(error)
        }
      }) as ReturnType<ProviderMethod<K>>
    }

    shutdown.push(async () => {
      stopped = true
      const current = worker
      release(new Error('External session worker has stopped'))
      await current?.terminate()
    })
    return {
      group: provider.group,
      sources: provider.sources,
      probeStatus: () => call('probeStatus'),
      listRawSessions: () => call('listRawSessions'),
      readTranscript: (...args) => call('readTranscript', ...args),
      searchTranscript: (...args) => call('searchTranscript', ...args),
      ...(provider.searchSessionIdsByText && {
        searchSessionIdsByText: (...args) => call('searchSessionIdsByText', ...args)
      }),
      resolveWatchTarget: (...args) => call('resolveWatchTarget', ...args)
    }
  }

  return {
    providers: [
      wrap(new CodexSessionProvider()),
      wrap(new CursorSessionProvider()),
      wrap(new AntigravitySessionProvider()),
      wrap(new ClaudeSessionProvider())
    ],
    async close() {
      await Promise.all(shutdown.map((stop) => stop()))
    }
  }
}
