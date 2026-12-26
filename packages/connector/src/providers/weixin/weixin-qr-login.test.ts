import type { WeixinQrSession } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { WeixinHttpClient } from './weixin-http-client.js'
import { WeixinQrLoginRunner, resolveWeixinRedirectBaseUrl } from './weixin-qr-login.js'
import type { WeixinConfirmedCredentials } from './weixin-types.js'

async function waitForCondition(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 15))
  }
  throw new Error('Timed out waiting for condition')
}

describe('WeixinQrLoginRunner', () => {
  it('handles wait -> scaned_but_redirect host switch -> need_verifycode wrong & right PIN -> confirmed', async () => {
    const seenUrls: string[] = []
    let statusStep = 0
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seenUrls.push(url)
      if (url.includes('/get_bot_qrcode')) {
        return new Response(
          JSON.stringify({ ret: 0, qrcode: 'qr1', qrcode_img_content: 'https://wx.test/qr1' })
        )
      }
      const parsed = new URL(url)
      const verifyCode = parsed.searchParams.get('verify_code')
      if (statusStep === 0) {
        statusStep += 1
        return new Response(
          JSON.stringify({
            ret: 0,
            status: 'scaned_but_redirect',
            redirect_host: 'idc-sh.weixin.qq.com'
          })
        )
      }
      if (statusStep === 1) {
        statusStep += 1
        return new Response(JSON.stringify({ ret: 0, status: 'confirmed_but_need_verifycode' }))
      }
      if (verifyCode === '0000') {
        return new Response(JSON.stringify({ ret: 0, status: 'need_verifycode' }))
      }
      if (verifyCode === '4242') {
        return new Response(
          JSON.stringify({
            ret: 0,
            status: 'confirmed',
            bot_token: 'tok-ok',
            ilink_bot_id: 'bot1@im.bot',
            ilink_user_id: 'owner1@im.wechat',
            baseurl: 'https://idc-sh.weixin.qq.com'
          })
        )
      }
      return new Response(JSON.stringify({ ret: 0, status: 'wait' }))
    }) as typeof fetch

    const client = new WeixinHttpClient({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      fetchImpl
    })
    const snapshots: WeixinQrSession[] = []
    let confirmed: WeixinConfirmedCredentials | null = null

    const runner = new WeixinQrLoginRunner({
      sessionId: 's1',
      client,
      pollTimeoutMs: 500,
      retryDelayMs: 20,
      onStateChange: (s) => snapshots.push(s),
      onConfirmed: (creds) => {
        confirmed = creds
      },
      onBindedRedirect: () => {}
    })

    runner.start()

    await waitForCondition(() => runner.getSnapshot().status === 'need_verifycode')
    // Verify host switched to redirect_host after scaned_but_redirect
    expect(
      seenUrls.some((u) => u.startsWith('https://idc-sh.weixin.qq.com/ilink/bot/get_qrcode_status'))
    ).toBe(true)

    // Submit wrong PIN -> expect inline error
    runner.submitVerifyCode('0000')
    await waitForCondition(
      () =>
        runner.getSnapshot().status === 'need_verifycode' &&
        runner.getSnapshot().verifyCodeError !== null
    )
    expect(runner.getSnapshot().verifyCodeError).toContain('Incorrect code')

    // Submit right PIN -> confirmed
    runner.submitVerifyCode('4242')
    await waitForCondition(() => runner.getSnapshot().status === 'confirmed')
    expect(confirmed).toEqual({
      botToken: 'tok-ok',
      ilinkBotId: 'bot1@im.bot',
      ownerUserId: 'owner1@im.wechat',
      baseUrl: 'https://idc-sh.weixin.qq.com'
    })
  })

  it('auto-refreshes expired and verify_code_blocked up to 3 times then stops at expired for manual refresh', async () => {
    let qrCount = 0
    let blockedOnce = false
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/get_bot_qrcode')) {
        qrCount += 1
        return new Response(
          JSON.stringify({
            ret: 0,
            qrcode: `qr${qrCount}`,
            qrcode_img_content: `https://wx.test/qr${qrCount}`
          })
        )
      }
      if (!blockedOnce) {
        blockedOnce = true
        return new Response(JSON.stringify({ ret: 0, status: 'verify_code_blocked' }))
      }
      if (qrCount <= 4) {
        return new Response(JSON.stringify({ ret: 0, status: 'expired' }))
      }
      return new Response(JSON.stringify({ ret: 0, status: 'binded_redirect' }))
    }) as typeof fetch

    const client = new WeixinHttpClient({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      fetchImpl
    })
    let bindedCalled = false

    const runner = new WeixinQrLoginRunner({
      sessionId: 's2',
      client,
      pollTimeoutMs: 500,
      retryDelayMs: 20,
      maxRefreshes: 3,
      onStateChange: () => {},
      onConfirmed: () => {},
      onBindedRedirect: () => {
        bindedCalled = true
      }
    })

    runner.start()
    // 1 initial + 3 auto refreshes = 4 QR fetches total, then stops at expired
    await waitForCondition(() => runner.getSnapshot().status === 'expired')
    expect(qrCount).toBe(4)
    expect(runner.getSnapshot().refreshCount).toBe(3)

    // Manual refresh resets counter and completes via binded_redirect
    runner.manualRefresh()
    await waitForCondition(() => runner.getSnapshot().status === 'binded_redirect')
    expect(bindedCalled).toBe(true)
    expect(qrCount).toBe(5)
  })

  it('preserves verify_code_blocked status with refreshed QR while polling wait', async () => {
    let qrCount = 0
    let pollCount = 0
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/get_bot_qrcode')) {
        qrCount += 1
        return new Response(
          JSON.stringify({
            ret: 0,
            qrcode: `qr${qrCount}`,
            qrcode_img_content: `https://wx.test/qr${qrCount}`
          })
        )
      }
      pollCount += 1
      if (pollCount === 1) {
        return new Response(JSON.stringify({ ret: 0, status: 'verify_code_blocked' }))
      }
      await new Promise((r) => setTimeout(r, 10))
      return new Response(JSON.stringify({ ret: 0, status: 'wait' }))
    }) as typeof fetch

    const client = new WeixinHttpClient({ baseUrl: 'https://ilinkai.weixin.qq.com', fetchImpl })
    const runner = new WeixinQrLoginRunner({
      sessionId: 's-blocked',
      client,
      pollTimeoutMs: 500,
      retryDelayMs: 20,
      onStateChange: () => {},
      onConfirmed: () => {},
      onBindedRedirect: () => {}
    })

    runner.start()
    await waitForCondition(() => qrCount === 2 && pollCount >= 3)
    const snap = runner.getSnapshot()
    expect(snap.status).toBe('verify_code_blocked')
    expect(snap.qrContent).toBe('https://wx.test/qr2')
    expect(snap.refreshCount).toBe(1)
    runner.cancel()
  })

  it('preserves http scheme only for loopback default base URLs on redirect', () => {
    expect(resolveWeixinRedirectBaseUrl('http://127.0.0.1:9000', '127.0.0.1:9001')).toBe(
      'http://127.0.0.1:9001'
    )
    expect(
      resolveWeixinRedirectBaseUrl('https://ilinkai.weixin.qq.com', 'http://idc.weixin.qq.com')
    ).toBe('https://idc.weixin.qq.com')
  })

  it('transitions to error instead of rejecting unhandled when onConfirmed or onBindedRedirect throws', async () => {
    for (const status of ['confirmed', 'binded_redirect'] as const) {
      const fetchImpl = (async (input: string | URL | Request) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes('/get_bot_qrcode')) {
          return new Response(
            JSON.stringify({ ret: 0, qrcode: 'qr-err', qrcode_img_content: 'https://wx.test/qr' })
          )
        }
        return new Response(
          JSON.stringify(
            status === 'confirmed'
              ? {
                  ret: 0,
                  status,
                  bot_token: 'tok',
                  ilink_bot_id: 'bot@im.bot',
                  ilink_user_id: 'owner@im.wechat'
                }
              : { ret: 0, status }
          )
        )
      }) as typeof fetch
      const client = new WeixinHttpClient({
        baseUrl: 'https://ilinkai.weixin.qq.com',
        fetchImpl
      })
      const runner = new WeixinQrLoginRunner({
        sessionId: `err-${status}`,
        client,
        pollTimeoutMs: 500,
        retryDelayMs: 10,
        onStateChange: () => {},
        onConfirmed: async () => {
          throw new Error('persist failed')
        },
        onBindedRedirect: async () => {
          throw new Error('no local account')
        }
      })
      runner.start()
      await waitForCondition(() => runner.getSnapshot().status === 'error')
      expect(runner.getSnapshot().errorMessage).toMatch(/persist failed|no local account/)
    }
  })
})
