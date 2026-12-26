import { AsyncLocalStorage } from 'node:async_hooks'
import type { WeixinConnectionStatus } from '@cowoo/shared'
import {
  WeixinApiError,
  isWeixinStaleTokenError,
  resolveWeixinEnvConfig,
  type WeixinHttpClient
} from './weixin-http-client.js'
import type { WeixinMessage } from './weixin-types.js'

const NOTIFY_STOP_TIMEOUT_MS = 5_000

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

export interface WeixinLongPollerOptions {
  readonly client: WeixinHttpClient
  readonly baseUrl: string
  readonly botToken: string
  readonly initialCursor: string
  readonly pollTimeoutMs?: number
  readonly retryDelayMs?: number
  readonly onMessage: (message: WeixinMessage) => Promise<void> | void
  readonly onCursor: (cursor: string) => Promise<void> | void
  readonly onStatusChange: (status: WeixinConnectionStatus, errorMessage?: string | null) => void
  readonly onStaleToken: () => Promise<void> | void
  readonly onWarning?: (event: string, error: unknown) => void
}

export class WeixinLongPoller {
  private readonly defaultPollTimeoutMs: number
  private readonly baseRetryDelayMs: number
  private cursor: string
  private readonly callbackContext = new AsyncLocalStorage<boolean>()
  private stopController: AbortController | null = null
  private loopPromise: Promise<void> | null = null
  private stopped = false
  private staleTokenDetected = false

  constructor(private readonly options: WeixinLongPollerOptions) {
    const envConfig = resolveWeixinEnvConfig()
    this.defaultPollTimeoutMs = options.pollTimeoutMs ?? envConfig.pollTimeoutMs
    this.baseRetryDelayMs = options.retryDelayMs ?? envConfig.retryDelayMs
    this.cursor = options.initialCursor
  }

  isRunning(): boolean {
    return this.loopPromise !== null && !this.stopped
  }

  start(): void {
    if (this.loopPromise) return
    this.stopped = false
    this.staleTokenDetected = false
    this.stopController = new AbortController()
    this.loopPromise = this.run(this.stopController.signal).finally(() => {
      this.loopPromise = null
    })
  }

  async stop(options?: { readonly skipNotifyStop?: boolean }): Promise<void> {
    if (this.stopped && !this.loopPromise) return
    this.stopped = true
    this.stopController?.abort()

    if (!this.staleTokenDetected && !options?.skipNotifyStop) {
      try {
        await this.options.client.notifyStop({
          baseUrl: this.options.baseUrl,
          botToken: this.options.botToken,
          signal: AbortSignal.timeout(NOTIFY_STOP_TIMEOUT_MS)
        })
      } catch (error) {
        this.options.onWarning?.('notifystop_failed', error)
      }
    }

    if (this.loopPromise && this.callbackContext.getStore() !== true) {
      await this.loopPromise
    }
  }

  private async handleStaleToken(): Promise<void> {
    this.stopped = true
    this.staleTokenDetected = true
    await this.callbackContext.run(true, () => this.options.onStaleToken())
  }

  private async sleepCancellable(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || ms <= 0) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  private async run(stopSignal: AbortSignal): Promise<void> {
    try {
      await this.options.client.notifyStart({
        baseUrl: this.options.baseUrl,
        botToken: this.options.botToken,
        signal: AbortSignal.any([stopSignal, AbortSignal.timeout(5_000)])
      })
    } catch (error) {
      if (this.stopped || stopSignal.aborted) return
      if (isWeixinStaleTokenError(error)) {
        await this.handleStaleToken()
        return
      }
      this.options.onWarning?.('notifystart_failed', error)
    }

    if (this.stopped || stopSignal.aborted) return
    this.options.onStatusChange('connected', null)

    let currentTimeoutMs = this.defaultPollTimeoutMs
    let consecutiveErrors = 0
    let isReconnecting = false

    while (!this.stopped && !stopSignal.aborted) {
      const pollSignal = AbortSignal.any([stopSignal, AbortSignal.timeout(currentTimeoutMs)])
      try {
        const res = await this.options.client.getUpdates({
          baseUrl: this.options.baseUrl,
          botToken: this.options.botToken,
          getUpdatesBuf: this.cursor,
          signal: pollSignal
        })

        if (this.stopped || stopSignal.aborted) return

        if (isWeixinStaleTokenError(res)) {
          await this.handleStaleToken()
          return
        }

        const ret = typeof res.ret === 'number' ? res.ret : 0
        const errcode = typeof res.errcode === 'number' ? res.errcode : 0
        if (ret !== 0 || errcode !== 0) {
          throw new WeixinApiError(
            `WeChat getupdates failed (ret=${ret}, errcode=${errcode})${res.errmsg ? `: ${res.errmsg}` : ''}`,
            { ret: res.ret, errcode: res.errcode, errmsg: res.errmsg }
          )
        }

        consecutiveErrors = 0
        if (isReconnecting) {
          isReconnecting = false
          this.options.onStatusChange('connected', null)
        }

        if (typeof res.longpolling_timeout_ms === 'number' && res.longpolling_timeout_ms > 0) {
          currentTimeoutMs = res.longpolling_timeout_ms
        }

        const nextCursor = res.get_updates_buf
        if (typeof nextCursor === 'string' && nextCursor.length > 0) {
          this.cursor = nextCursor
          await this.callbackContext.run(true, () => this.options.onCursor(nextCursor))
        }

        if (res.msgs && res.msgs.length > 0) {
          for (const msg of res.msgs) {
            if (this.stopped || stopSignal.aborted) return
            try {
              await this.callbackContext.run(true, () => this.options.onMessage(msg))
            } catch (error) {
              this.options.onWarning?.('inbound_message_failed', error)
            }
          }
        }
      } catch (error) {
        if (this.stopped || stopSignal.aborted) return

        // Normal per-poll timeout without external stop -> immediately start next long-poll cycle.
        if (isAbortError(error)) {
          consecutiveErrors = 0
          if (isReconnecting) {
            isReconnecting = false
            this.options.onStatusChange('connected', null)
          }
          continue
        }

        if (isWeixinStaleTokenError(error)) {
          await this.handleStaleToken()
          return
        }

        consecutiveErrors += 1
        isReconnecting = true
        const errMsg = error instanceof Error ? error.message : String(error)
        this.options.onStatusChange('reconnecting', errMsg)

        // Backoff: errors 1 & 2 -> 2s (2 * retryDelayMs); error 3 -> 30s (30 * retryDelayMs) & reset.
        let delayMs = this.baseRetryDelayMs * 2
        if (consecutiveErrors >= 3) {
          delayMs = this.baseRetryDelayMs * 30
          consecutiveErrors = 0
        }
        await this.sleepCancellable(delayMs, stopSignal)
      }
    }
  }
}
