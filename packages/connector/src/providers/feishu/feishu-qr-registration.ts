import * as LarkSdk from '@larksuiteoapi/node-sdk'
import type { ConnectorRegion } from '@cowoo/shared'
import type { QrRegistrationInput, QrRegistrationResult } from '../../connector-provider-adapter.js'
import { buildFeishuRequestedScopes, FEISHU_SUBSCRIBED_EVENTS } from './feishu-scopes.js'

export type RegisterAppFn = typeof LarkSdk.registerApp

export async function startFeishuQrRegistration(
  input: QrRegistrationInput,
  registerAppImpl: RegisterAppFn = LarkSdk.registerApp
): Promise<QrRegistrationResult> {
  let detectedDomain: ConnectorRegion = 'feishu'

  const result = await registerAppImpl({
    source: 'cowoo',
    appPreset: {
      name: input.appName,
      desc: input.appDescription
    },
    addons: {
      preset: false,
      scopes: {
        tenant: buildFeishuRequestedScopes(input.includeOptionalMentionFreeScope),
        user: []
      },
      events: {
        items: {
          tenant: [...FEISHU_SUBSCRIBED_EVENTS],
          user: []
        }
      }
    },
    ...(input.createOnly
      ? { createOnly: true }
      : input.existingAppId
        ? { appId: input.existingAppId }
        : {}),
    signal: input.signal,
    onQRCodeReady: (info) => {
      const expiresAt = Date.now() + Math.max(30, info.expireIn) * 1000
      input.onQrReady({ url: info.url, expiresAt })
    },
    onStatusChange: (info) => {
      if (info.status === 'domain_switched') {
        detectedDomain = detectedDomain === 'feishu' ? 'lark' : 'feishu'
      }
    }
  })

  const brand = result.user_info?.tenant_brand
  const domain: ConnectorRegion =
    brand === 'lark' ? 'lark' : brand === 'feishu' ? 'feishu' : detectedDomain

  return {
    appId: result.client_id,
    appSecret: result.client_secret,
    domain,
    scannerOpenId: result.user_info?.open_id
  }
}
