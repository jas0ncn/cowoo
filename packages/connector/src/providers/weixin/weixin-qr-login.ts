import type { WeixinQrSession, WeixinQrSessionStatus } from '@cowoo/shared'
import {
  WeixinApiError,
  resolveWeixinEnvConfig,
  type WeixinHttpClient
} from './weixin-http-client.js'
import {
  isWeixinAbortError,
  resolveWeixinRedirectBaseUrl,
  sleepCancellable
} from './weixin-qr-redirect.js'
import type { WeixinConfirmedCredentials } from './weixin-types.js'

export { resolveWeixinRedirectBaseUrl }

const DEFAULT_TOTAL_LOGIN_TIMEOUT_MS = 480_000
const DEFAULT_MAX_REFRESHES = 3

export interface WeixinQrLoginRunnerOptions {
  readonly sessionId: string
  readonly client: WeixinHttpClient
  readonly localTokenList?: readonly string[]
  readonly pollTimeoutMs?: number
  readonly retryDelayMs?: number
  readonly totalTimeoutMs?: number
  readonly maxRefreshes?: number
  readonly now?: () => number
  readonly onStateChange: (session: WeixinQrSession) => void
  readonly onConfirmed: (credentials: WeixinConfirmedCredentials) => Promise<void> | void
  readonly onBindedRedirect: () => Promise<void> | void
}

export class WeixinQrLoginRunner {
  private readonly pollTimeoutMs: number
  private readonly retryDelayMs: number
  private readonly totalTimeoutMs: number
  private readonly maxRefreshes: number
  private readonly now: () => number

  private status: WeixinQrSessionStatus = 'initializing'
  private qrCode: string | null = null
  private qrContent: string | null = null
  private pollBaseUrl: string
  private verifyCodeError: string | null = null
  private refreshCount = 0
  private expiresAt: number | null = null
  private errorMessage: string | null = null
  private pendingVerifyCode: string | null = null
  private verifyCodeWaiter: (() => void) | null = null
  private cycleAbort: AbortController | null = null
  private cancelled = false
  private running = false
  private restartRequested = false
  private runGeneration = 0

  constructor(private readonly options: WeixinQrLoginRunnerOptions) {
    const envConfig = resolveWeixinEnvConfig()
    this.pollTimeoutMs = options.pollTimeoutMs ?? envConfig.pollTimeoutMs
    this.retryDelayMs = options.retryDelayMs ?? envConfig.retryDelayMs
    this.totalTimeoutMs = options.totalTimeoutMs ?? DEFAULT_TOTAL_LOGIN_TIMEOUT_MS
    this.maxRefreshes = options.maxRefreshes ?? DEFAULT_MAX_REFRESHES
    this.now = options.now ?? (() => Date.now())
    this.pollBaseUrl = options.client.defaultBaseUrl
  }

  getSnapshot(): WeixinQrSession {
    return {
      sessionId: this.options.sessionId,
      status: this.status,
      qrContent: this.qrContent,
      verifyCodeError: this.verifyCodeError,
      refreshCount: this.refreshCount,
      maxRefreshes: this.maxRefreshes,
      expiresAt: this.expiresAt,
      errorMessage: this.errorMessage
    }
  }

  private emit(): void {
    this.options.onStateChange(this.getSnapshot())
  }

  private fail(error: unknown): void {
    this.status = 'error'
    this.errorMessage = error instanceof Error ? error.message : String(error)
    this.emit()
  }

  start(): void {
    if (this.cancelled || this.running) return
    this.running = true
    const generation = ++this.runGeneration
    void this.runLoop(generation).catch((error) => this.fail(error))
  }

  submitVerifyCode(pin: string): WeixinQrSession {
    const trimmed = pin.trim()
    if (!trimmed) throw new Error('Verification code is required')
    this.pendingVerifyCode = trimmed
    this.verifyCodeError = null
    this.emit()
    this.wakeVerifyWaiter()
    return this.getSnapshot()
  }

  manualRefresh(): WeixinQrSession {
    if (this.cancelled) throw new Error('QR session has been cancelled')
    this.refreshCount = 0
    this.pendingVerifyCode = null
    this.verifyCodeError = null
    this.errorMessage = null
    this.status = 'initializing'
    this.qrCode = null
    this.qrContent = null
    this.pollBaseUrl = this.options.client.defaultBaseUrl
    this.emit()
    if (this.running) {
      this.restartRequested = true
      this.wakeVerifyWaiter()
      this.cycleAbort?.abort()
    } else {
      this.start()
    }
    return this.getSnapshot()
  }

  cancel(): void {
    if (this.cancelled) return
    this.cancelled = true
    this.restartRequested = false
    this.wakeVerifyWaiter()
    this.cycleAbort?.abort()
    if (this.status !== 'confirmed' && this.status !== 'binded_redirect') {
      this.status = 'cancelled'
      this.emit()
    }
  }

  private wakeVerifyWaiter(): void {
    const wake = this.verifyCodeWaiter
    this.verifyCodeWaiter = null
    wake?.()
  }

  private async waitForVerifyCode(deadlineAt: number, signal: AbortSignal): Promise<string | null> {
    if (this.pendingVerifyCode) return this.pendingVerifyCode
    const remainingMs = deadlineAt - this.now()
    if (remainingMs <= 0 || signal.aborted) return null
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        if (this.verifyCodeWaiter === done) this.verifyCodeWaiter = null
        resolve()
      }
      const timer = setTimeout(done, remainingMs)
      this.verifyCodeWaiter = done
      signal.addEventListener('abort', done, { once: true })
    })
    return this.pendingVerifyCode
  }

  private async fetchFreshQrCode(
    signal: AbortSignal,
    nextStatus: WeixinQrSessionStatus = 'wait'
  ): Promise<void> {
    this.pollBaseUrl = this.options.client.defaultBaseUrl
    const res = await this.options.client.getBotQrCode(this.options.localTokenList ?? [], signal)
    if (!res.qrcode || !res.qrcode_img_content) {
      throw new Error('WeChat iLink did not return a QR code')
    }
    this.qrCode = res.qrcode
    this.qrContent = res.qrcode_img_content
    this.expiresAt = this.now() + this.totalTimeoutMs
    this.status = nextStatus
    this.errorMessage = null
    this.emit()
  }

  private async tryAutoRefresh(
    signal: AbortSignal,
    emitBlockedNotice: boolean
  ): Promise<'refreshed' | 'expired' | 'aborted' | 'error'> {
    this.pendingVerifyCode = null
    this.verifyCodeError = null
    if (this.refreshCount >= this.maxRefreshes) {
      this.status = 'expired'
      this.emit()
      return 'expired'
    }
    this.refreshCount += 1
    try {
      await this.fetchFreshQrCode(signal, emitBlockedNotice ? 'verify_code_blocked' : 'wait')
      return 'refreshed'
    } catch (error) {
      if (this.cancelled || this.restartRequested) return 'aborted'
      this.fail(error)
      return 'error'
    }
  }

  private async runLoop(generation: number): Promise<void> {
    try {
      while (!this.cancelled && generation === this.runGeneration) {
        this.restartRequested = false
        const cycleController = new AbortController()
        this.cycleAbort = cycleController
        const deadlineAt = this.now() + this.totalTimeoutMs

        try {
          await this.fetchFreshQrCode(cycleController.signal)
        } catch (error) {
          if (this.cancelled) return
          if (this.restartRequested) continue
          this.fail(error)
          return
        }

        const outcome = await this.pollUntilCycleEnds(
          generation,
          deadlineAt,
          cycleController.signal
        )
        if (outcome === 'done' || (outcome === 'expired' && !this.restartRequested)) return
      }
    } finally {
      if (generation === this.runGeneration) {
        this.running = false
        this.cycleAbort = null
      }
    }
  }

  private async pollUntilCycleEnds(
    generation: number,
    deadlineAt: number,
    signal: AbortSignal
  ): Promise<'restart' | 'expired' | 'done'> {
    while (!this.cancelled && !this.restartRequested && generation === this.runGeneration) {
      if (this.now() >= deadlineAt) {
        this.status = 'expired'
        this.emit()
        return 'expired'
      }
      if (!this.qrCode) return 'restart'

      const pollSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.min(this.pollTimeoutMs, Math.max(1, deadlineAt - this.now())))
      ])
      const sentVerifyCode = this.pendingVerifyCode ?? undefined

      let statusRes
      try {
        statusRes = await this.options.client.getQrCodeStatus({
          baseUrl: this.pollBaseUrl,
          qrcode: this.qrCode,
          verifyCode: sentVerifyCode,
          signal: pollSignal
        })
      } catch (error) {
        if (this.cancelled) return 'done'
        if (this.restartRequested) return 'restart'
        const retryable =
          isWeixinAbortError(error) ||
          !(error instanceof WeixinApiError) ||
          error.httpStatus === 524 ||
          (error.httpStatus !== undefined && error.httpStatus >= 500)
        if (retryable) {
          await sleepCancellable(this.retryDelayMs, signal)
          continue
        }
        this.fail(error)
        return 'done'
      }

      if (this.cancelled) return 'done'
      if (this.restartRequested) return 'restart'

      const rawStatus = (statusRes.status ?? 'wait').trim()
      if (rawStatus === 'wait') {
        if (this.status !== 'wait' && this.status !== 'verify_code_blocked') {
          this.status = 'wait'
          this.emit()
        }
      } else if (rawStatus === 'scaned' || rawStatus === 'scaned_but_redirect') {
        if (sentVerifyCode) {
          this.pendingVerifyCode = null
          this.verifyCodeError = null
        }
        if (rawStatus === 'scaned_but_redirect' && statusRes.redirect_host) {
          this.pollBaseUrl = resolveWeixinRedirectBaseUrl(
            this.options.client.defaultBaseUrl,
            statusRes.redirect_host
          )
        }
        if (this.status !== rawStatus) {
          this.status = rawStatus
          this.emit()
        }
      } else if (rawStatus.includes('need_verifycode')) {
        this.verifyCodeError = sentVerifyCode ? 'Incorrect code. Please try again.' : null
        if (sentVerifyCode) this.pendingVerifyCode = null
        this.status = 'need_verifycode'
        this.emit()
        const pin = await this.waitForVerifyCode(deadlineAt, signal)
        if (this.cancelled) return 'done'
        if (this.restartRequested) return 'restart'
        if (!pin) {
          this.status = 'expired'
          this.emit()
          return 'expired'
        }
      } else if (rawStatus === 'verify_code_blocked' || rawStatus === 'expired') {
        const res = await this.tryAutoRefresh(signal, rawStatus === 'verify_code_blocked')
        if (res === 'expired') return 'expired'
        if (res === 'error') return 'done'
        if (res === 'aborted') return this.cancelled ? 'done' : 'restart'
      } else if (rawStatus === 'confirmed') {
        const botToken = statusRes.bot_token?.trim()
        const ilinkBotId = statusRes.ilink_bot_id?.trim()
        const ownerUserId = statusRes.ilink_user_id?.trim()
        if (!botToken || !ilinkBotId || !ownerUserId) {
          this.fail(new Error('WeChat login confirmed without complete credentials'))
          return 'done'
        }
        const resolvedBaseUrl = statusRes.baseurl?.trim()
          ? resolveWeixinRedirectBaseUrl(
              this.options.client.defaultBaseUrl,
              statusRes.baseurl.trim()
            )
          : this.options.client.defaultBaseUrl
        try {
          await this.options.onConfirmed({
            botToken,
            ilinkBotId,
            ownerUserId,
            baseUrl: resolvedBaseUrl
          })
        } catch (error) {
          if (this.cancelled) return 'done'
          this.fail(error)
          return 'done'
        }
        if (this.cancelled) return 'done'
        this.status = 'confirmed'
        this.verifyCodeError = null
        this.errorMessage = null
        this.emit()
        return 'done'
      } else if (rawStatus === 'binded_redirect') {
        try {
          await this.options.onBindedRedirect()
        } catch (error) {
          if (this.cancelled) return 'done'
          this.fail(error)
          return 'done'
        }
        if (this.cancelled) return 'done'
        this.status = 'binded_redirect'
        this.verifyCodeError = null
        this.errorMessage = null
        this.emit()
        return 'done'
      } else {
        await sleepCancellable(this.retryDelayMs, signal)
      }
    }
    return this.restartRequested ? 'restart' : 'done'
  }
}
