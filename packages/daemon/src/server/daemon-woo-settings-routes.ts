import { isDeepStrictEqual } from 'node:util'
import { UnsupportedReasoningError } from '@cowoo/agent-engine'
import { WooSettingsSchema, sameWooDirectOwner, type WooDirectOwner } from '@cowoo/shared'
import type { Hono } from 'hono'
import { type WooSettingsStore, InvalidWooSettingsError } from '../settings/woo-settings-store.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerWooSettingsRoutes(
  app: Hono,
  store: WooSettingsStore,
  engines: EngineSettingsStore,
  onRuntimeChanged?: (engineChanged: boolean) => void,
  canSelectFeishuOwner?: (owner: WooDirectOwner) => boolean
): void {
  app.get('/api/settings/woo', (c) => c.json({ settings: store.get() }))

  app.put('/api/settings/woo', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = WooSettingsSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const engine = parsed.data.engine ? engines.getAll()[parsed.data.engine] : undefined
    if (parsed.data.engine && !engine?.enabled) {
      return c.json({ error: 'The selected engine is disabled or unknown.' }, 400)
    }
    const owner = parsed.data.feishuOwner
    const previous = store.get()
    const previousOwner = previous.feishuOwner
    if (
      owner &&
      !(previousOwner && sameWooDirectOwner(previousOwner, owner)) &&
      !canSelectFeishuOwner?.(owner)
    ) {
      return c.json(
        { error: 'Verify this account with the current Woo Bot before selecting it.' },
        400
      )
    }
    try {
      const settings = await store.replace(parsed.data)
      onRuntimeChanged?.(
        previous.engine !== settings.engine ||
          previous.model !== settings.model ||
          previous.permissionMode !== settings.permissionMode ||
          !isDeepStrictEqual(previous.reasoning, settings.reasoning)
      )
      return c.json({ settings })
    } catch (error) {
      if (error instanceof InvalidWooSettingsError || error instanceof UnsupportedReasoningError) {
        return c.json({ error: error.message }, 400)
      }
      throw error
    }
  })
}
