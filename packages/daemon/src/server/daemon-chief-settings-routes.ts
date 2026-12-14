import { UnsupportedReasoningError } from '@cowoo/agent-engine'
import { ChiefSettingsSchema, sameChiefDirectOwner, type ChiefDirectOwner } from '@cowoo/shared'
import type { Hono } from 'hono'
import {
  type ChiefSettingsStore,
  InvalidChiefSettingsError
} from '../settings/chief-settings-store.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerChiefSettingsRoutes(
  app: Hono,
  store: ChiefSettingsStore,
  engines: EngineSettingsStore,
  onRuntimeChanged?: () => void,
  canSelectFeishuOwner?: (owner: ChiefDirectOwner) => boolean
): void {
  app.get('/api/settings/chief', (c) => c.json({ settings: store.get() }))

  app.put('/api/settings/chief', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ChiefSettingsSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const engine = parsed.data.engine ? engines.getAll()[parsed.data.engine] : undefined
    if (parsed.data.engine && !engine?.enabled) {
      return c.json({ error: 'The selected engine is disabled or unknown.' }, 400)
    }
    const owner = parsed.data.feishuOwner
    const previousOwner = store.get().feishuOwner
    if (
      owner &&
      !(previousOwner && sameChiefDirectOwner(previousOwner, owner)) &&
      !canSelectFeishuOwner?.(owner)
    ) {
      return c.json(
        { error: 'Verify this account with the current Chief Bot before selecting it.' },
        400
      )
    }
    try {
      const settings = await store.replace(parsed.data)
      onRuntimeChanged?.()
      return c.json({ settings })
    } catch (error) {
      if (
        error instanceof InvalidChiefSettingsError ||
        error instanceof UnsupportedReasoningError
      ) {
        return c.json({ error: error.message }, 400)
      }
      throw error
    }
  })
}
