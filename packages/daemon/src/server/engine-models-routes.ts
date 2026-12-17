import { EngineKindSchema } from '@cowoo/shared'
import type { Hono } from 'hono'
import { loadAllEngineModelCatalogs, refreshEngineModels } from '@cowoo/agent-engine'
import type { EngineModelSyncService } from '../engine-models/model-catalog-service.js'
import type { EngineInstaller } from '../engines/engine-installer.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'

export function registerEngineModelRoutes(
  app: Hono,
  engineSettingsStore: EngineSettingsStore,
  engineInstaller?: EngineInstaller,
  modelCatalogService?: EngineModelSyncService
): void {
  app.get('/api/models', async (c) => {
    const catalogs = modelCatalogService
      ? await modelCatalogService.getCatalogs()
      : await loadAllEngineModelCatalogs()
    modelCatalogService?.requestStaleRefresh()
    return c.json({ catalogs })
  })

  app.post('/api/models/:engine/refresh', async (c) => {
    const parsed = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!parsed.success) return c.json({ error: 'Invalid engine.' }, 400)
    try {
      const catalog = modelCatalogService
        ? await modelCatalogService.refreshEngine(parsed.data, {
            manual: true,
            signal: c.req.raw.signal
          })
        : await refreshEngineModels(
            parsed.data,
            engineSettingsStore.get(parsed.data),
            engineInstaller?.resolveNodeExecutable,
            c.req.raw.signal
          )
      return c.json({ catalog })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
}
