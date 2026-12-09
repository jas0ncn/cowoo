import { isDeepStrictEqual } from 'node:util'
import {
  CreateCustomEngineSchema,
  configuredEngineExecutable,
  EngineKindSchema,
  EngineOrderInputSchema,
  EngineQuotaRefreshInputSchema,
  type EngineVersionUpdatesResponse,
  InspectPathsInputSchema,
  StartEngineOperationSchema,
  UpdateEngineCliSettingsInputSchema,
  UpdateProjectInputSchema
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  checkEngineUpdates,
  probeInstalledEngines,
  loadAllEngineModelCatalogs,
  refreshEngineModels,
  UnsupportedReasoningError
} from '@cowoo/agent-engine'
import type { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import type { EngineInstaller } from '../engines/engine-installer.js'
import type { EngineOperations } from '../engines/engine-operations.js'
import { checkManagedEngineUpdates } from '../engines/managed-engine-updates.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { inspectRepoPaths } from '../workspace/workspace-provisioner.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerProjectAndSettingsRoutes(
  app: Hono,
  repository: ProjectRepository,
  engineSettingsStore: EngineSettingsStore,
  engineQuotaService?: EngineQuotaService,
  engineInstaller?: EngineInstaller,
  engineOperations?: EngineOperations
): () => ReturnType<typeof probeInstalledEngines> {
  type Probes = Awaited<ReturnType<typeof probeInstalledEngines>>
  const ordered = (list: Probes) => {
    const settings = engineSettingsStore.getAll()
    const ids = Object.keys(settings)
    return list.toSorted((a, b) => ids.indexOf(a.engine) - ids.indexOf(b.engine))
  }
  const activeOrder = (list: Probes) =>
    ordered(list)
      .filter((p) => p.available && engineSettingsStore.get(p.engine).enabled)
      .map((p) => p.engine)
  let probes: ReturnType<typeof probeInstalledEngines> | undefined
  const refreshProbes = () => {
    const pending: Promise<Probes> = probeInstalledEngines(
      engineSettingsStore.getAll(),
      engineInstaller?.resolveInstalledNode
    )
      .then((list) => {
        if (probes === pending) {
          engineSettingsStore.reorder(activeOrder(list))
        }
        return ordered(list).map((probe) => ({
          ...probe,
          installable: engineInstaller?.supports(probe.engine) ?? false
        }))
      })
      .catch((err) => {
        if (probes === pending) {
          probes = undefined
        }
        throw err
      })
    return (probes = pending)
  }

  app.post('/api/projects/inspect-paths', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = InspectPathsInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      return c.json({ repos: inspectRepoPaths(parsed.data.paths) })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.patch('/api/projects/:projectId', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateProjectInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      const updated = repository.updateProject(c.req.param('projectId'), parsed.data)
      if (!updated) {
        return c.json({ error: 'Project not found' }, 404)
      }
      return c.json({ project: updated })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/engines', async (c) => {
    const engines = await refreshProbes()
    return c.json({ engines })
  })

  app.get('/api/models', async (c) => {
    const catalogs = await loadAllEngineModelCatalogs()
    return c.json({ catalogs })
  })

  app.post('/api/models/:engine/refresh', async (c) => {
    const parsed = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!parsed.success) return c.json({ error: 'Invalid engine.' }, 400)
    try {
      const catalog = await refreshEngineModels(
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

  app.get('/api/settings/engines/updates', async (c) => {
    const detected = await (probes ?? refreshProbes())
    const settings = engineSettingsStore.getAll()
    const external = detected.filter((probe) => {
      const engine = settings[probe.engine]
      return (
        !engine?.managedInstallation ||
        configuredEngineExecutable(engine) !== engine.managedInstallation.executablePath
      )
    })
    const [updates, managedUpdates] = await Promise.all([
      checkEngineUpdates(external),
      checkManagedEngineUpdates(settings)
    ])
    return c.json({ updates, managedUpdates } satisfies EngineVersionUpdatesResponse)
  })

  app.get('/api/settings/engines', async (c) => {
    const engines = await refreshProbes()
    return c.json({ settings: engineSettingsStore.getAll(), engines })
  })

  app.post('/api/settings/engines', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const input = CreateCustomEngineSchema.safeParse(body.data)
    if (!input.success) return c.json({ error: input.error.flatten() }, 400)
    if (!engineSettingsStore.createCustom(input.data))
      return c.json({ error: 'An engine with this name already exists.' }, 409)
    const engines = await refreshProbes()
    return c.json({ settings: engineSettingsStore.getAll(), engines }, 201)
  })

  app.get('/api/settings/engines/operations', (c) => {
    return c.json({ operations: engineOperations?.list() ?? [] })
  })

  app.get('/api/settings/engines/:engine/install-preview', async (c) => {
    const engine = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!engine.success || !engineInstaller?.supports(engine.data)) {
      return c.json({ error: 'Managed installation is unavailable for this engine.' }, 400)
    }
    const preview = await engineOperations?.preview(engine.data)
    if (!preview)
      return c.json({ error: 'Managed installation is unavailable for this engine.' }, 400)
    return c.json({ preview })
  })

  app.post('/api/settings/engines/:engine/operations', async (c) => {
    const engine = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!engine.success || !engineOperations || !engineInstaller?.supports(engine.data)) {
      return c.json({ error: 'Managed installation is unavailable for this engine.' }, 400)
    }
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const input = StartEngineOperationSchema.safeParse(body.data)
    if (!input.success) return c.json({ error: 'Unknown engine operation.' }, 400)
    const operation = engineOperations.start(
      engine.data,
      input.data.kind,
      () => {
        probes = undefined
        engineQuotaService?.onSettingsChanged()
      },
      input.data.requestId
    )
    if (!operation)
      return c.json({ error: 'An operation is already running for this engine.' }, 409)
    return c.json({ operation }, 202)
  })

  app.put('/api/settings/engines/order', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const input = EngineOrderInputSchema.safeParse(body.data)
    if (!input.success) return c.json({ error: input.error.flatten() }, 400)
    const list = await (probes ?? refreshProbes())
    const active = new Set(activeOrder(list))
    if (input.data.order.some((id) => !active.has(id)) || input.data.order.length !== active.size)
      return c.json({ error: 'Order must contain all enabled and installed engines' }, 400)
    engineSettingsStore.reorder(input.data.order)
    engineQuotaService?.onSettingsChanged()
    return c.json({ engines: ordered(list) })
  })

  app.patch('/api/settings/engines/:engine', async (c) => {
    const engineParsed = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!engineParsed.success) {
      return c.json({ error: 'Unsupported engine kind' }, 400)
    }
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const bodyParsed = UpdateEngineCliSettingsInputSchema.safeParse(body.data)
    if (!bodyParsed.success) {
      return c.json({ error: bodyParsed.error.flatten() }, 400)
    }
    if (!engineSettingsStore.getAll()[engineParsed.data])
      return c.json({ error: 'Unknown engine' }, 404)
    const previous = engineSettingsStore.get(engineParsed.data)
    if (bodyParsed.data.preferredSource === 'managed' && !previous.managedInstallation)
      return c.json({ error: 'This engine has no managed installation.' }, 409)
    try {
      const updated = engineSettingsStore.update(engineParsed.data, bodyParsed.data)
      const executableChanged =
        configuredEngineExecutable(previous) !== configuredEngineExecutable(updated)
      const environmentChanged = !isDeepStrictEqual(previous.env, updated.env)
      const engines = await (executableChanged || environmentChanged || !probes
        ? refreshProbes()
        : probes)
      if (previous.enabled !== updated.enabled) engineSettingsStore.reorder(activeOrder(engines))
      if (previous.enabled !== updated.enabled || executableChanged || environmentChanged) {
        engineQuotaService?.onSettingsChanged()
      }
      return c.json({ settings: engineSettingsStore.getAll(), engines: ordered(engines) })
    } catch (error) {
      if (error instanceof UnsupportedReasoningError) return c.json({ error: error.message }, 400)
      throw error
    }
  })

  app.post('/api/engines/refresh', async (c) => {
    const engines = await refreshProbes()
    return c.json({ settings: engineSettingsStore.getAll(), engines })
  })

  app.get('/api/engines/quota', (c) => {
    return c.json({ quotas: engineQuotaService?.getSnapshots() ?? [] })
  })

  app.post('/api/engines/quota/refresh', async (c) => {
    const rawBody = await c.req.text()
    let parsedBody: unknown = {}
    if (rawBody.trim()) {
      try {
        parsedBody = JSON.parse(rawBody)
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400)
      }
    }
    const parsed = EngineQuotaRefreshInputSchema.safeParse(parsedBody)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    if (!engineQuotaService) {
      return c.json({ quotas: [] })
    }
    if (parsed.data.engine) {
      await engineQuotaService.refreshEngine(parsed.data.engine, { manual: true })
      return c.json({ quotas: engineQuotaService.getSnapshots() })
    }
    const quotas = await engineQuotaService.refreshAll({ manual: true })
    return c.json({ quotas })
  })

  return async () => ordered(await (probes ?? refreshProbes()))
}
